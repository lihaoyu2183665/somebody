const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const payment = require('../../utils/payment');
const profile = require('../../utils/profile');
const roster = require('../../utils/roster');
const exporter = require('../../utils/export-file');
const person = require('../../utils/person');
const avatarUtil = require('../../utils/avatar');

// 订单卡片同时带收款展示字段与名单字段：管理员在活动详情里即可查看报名人员资料并导出名单。
function decorateOrder(row, trip, member) {
    return Object.assign(
        payment.decorateOrder(row),
        roster.decorateOrder(row, trip, member),
        {
            ownerText: row.owner_name || '雪友',
            contactText: row.contact_name || '未填写',
            noteText: row.note || '无备注',
            paymentNoteText: row.payment_note || '未提交付款信息',
            participantName: row.participant_name || row.contact_name || '未填写',
            participantIdText: profile.normalizeIdCard(row.participant_id_card) || '未填写',
            participantPhone: row.participant_phone || row.contact_phone || '未填写',
            participantGender: profile.genderLabel(row.participant_gender),
        }
    );
}

// 报名者头像墙：把公开匿名名单解析成可直接渲染的头像字段。
// 会员头像走云端签名地址；无头像者用昵称首字卡通头像。
async function buildRosterAvatars(list) {
    const rows = Array.isArray(list) ? list : [];
    return Promise.all(rows.map(async (row) => {
        const info = await avatarUtil.resolve(row.avatar || '', row.nickname || '雪友');
        return {
            key: row.key,
            // ownerId 仅管理员请求的头像墙才有值，供点头像精确关联实名报名信息；
            // 普通会员头像墙该字段为空，点击不会拿到任何报名数据。
            ownerId: row.ownerId || '',
            nickname: row.nickname || '雪友',
            people: row.people || 1,
            peopleText: `已报 ${row.people || 1} 人`,
            photoUrl: info.photoUrl || '',
            avatarClass: info.className || '',
            frameClass: avatarUtil.frameClass(row.frame),
            glyph: info.glyph || '雪',
            isPhoto: !!info.isPhoto,
            // 已支付彩色；仅报名未付款黑白显示（含头像框与修饰圈）。
            isPaid: row.isPaid !== false,
            // 性别修饰圈：男深蓝 / 女粉红 / 未知中性。仅用于着色，不涉及实名信息。
            ringClass: row.gender === 'male' ? 'roster-ring-male'
                : row.gender === 'female' ? 'roster-ring-female' : 'roster-ring-default',
        };
    }));
}

// 活动发布人（拼团人）完整档案：仅管理员可在名单里点开查看。
function publisherPerson(trip, member, tripTitle) {
    const row = member || {};
    const idCard = profile.normalizeIdCard(row.id_card_no || '');
    return {
        name: row.real_name || row.display_name || trip.owner_name || '俱乐部',
        phone: row.phone || '未填写',
        genderText: profile.genderLabel(row.gender),
        nickname: row.display_name || trip.owner_name || '俱乐部',
        idCardText: idCard || '未填写',
        idCardSource: idCard ? '会员档案' : '未填写',
        roleText: ui.roleLabel(row.role),
        roleColor: ui.roleColor(row.role, row.status),
        level: ui.levelLabel(row.snow_level),
        hasProfile: !!row.owner_id,
        extraLines: [
            person.line('参团活动', tripTitle),
            person.line('发布身份', '活动发布人 / 拼团人'),
        ],
    };
}

// 参团订单报名人：会员档案 + 订单与收款明细，点姓名后按管理员权限展示。
function orderPerson(order, member) {
    return {
        name: order.realName,
        phone: order.phone,
        genderText: order.genderText,
        nickname: order.nickname,
        idCardText: order.idCardText,
        idCardSource: order.idCardSource,
        roleText: order.roleText,
        roleColor: order.roleColor,
        level: order.level,
        hasProfile: !!(member && member.owner_id),
        extraLines: [
            person.line('参团活动', order.tripTitle),
            person.line('价格档位', `${order.optionText} × ${order.quantity}`),
            person.line('订单金额', `¥${order.amountText}`),
            person.line('报名 / 支付状态', `${order.orderStatusText} / ${order.paymentStatusText}`),
            person.line('收款方式', order.paymentChannelText),
            person.line('业务单号', order.outTradeNoText),
            person.line('付款信息', order.paymentNoteText),
            person.line('备注', order.noteText),
            person.line('报名时间', order.createdText),
        ].concat(order.signupFieldsText ? [person.line('报名补充信息', order.signupFieldsText)] : []),
    };
}

// 一条订单展开成多条名单项（每人一行）。第一人沿用订单实名快照，其余取 participants_json。
function orderPeople(row, member) {
    const list = (row.participants && row.participants.length) ? row.participants : [{
        name: row.realName, idCardNo: row.idCardFull, phone: row.phone, gender: row.genderText,
    }];
    return list.map((p, i) => {
        const base = orderPerson(row, member);
        return Object.assign({}, base, {
            key: `order-${row.id}-p${i}`,
            // ownerId 用于「已报名人员」头像墙点头像时精确关联该报名人名下的实名报名信息。
            ownerId: row.ownerId || '',
            roleKind: 'signup',
            name: p.name || row.realName,
            roleKindText: list.length > 1 ? `报名人 ${i + 1}/${list.length}` : '报名人',
            subText: `${row.optionText} · ${row.quantity} 人`,
            statusText: row.paymentStatusText, statusTone: row.paymentTone,
            orderId: row.id, isPaid: row.isPaid,
            person: Object.assign({}, base, {
                name: p.name || row.realName,
                phone: p.phone || row.phone,
                genderText: profile.genderLabel(p.gender || row.genderText),
                idCardText: profile.normalizeIdCard(p.idCardNo || row.idCardFull) || '未填写',
            }),
        });
    });
}

function safeFileName(value) {
    return String(value || '活动').replace(/[\\/:*?"<>|\s]/g, '_').slice(0, 20);
}

function promptText(title, placeholder) {
    return new Promise(resolve => {
        wx.showModal({
            title,
            content: '',
            editable: true,
            placeholderText: placeholder,
            confirmText: '提交',
            cancelText: '取消',
            confirmColor: '#3D78A8',
            success: result => resolve(result.confirm ? (result.content || '').trim() : null),
            fail: () => resolve(null),
        });
    });
}

// 报名前的风险告知条款，集中维护；页面按序渲染，确认报名前必须逐条阅读并勾选同意。
const RISK_LINES = [
    '滑雪属于高风险体育运动，存在摔倒、碰撞、骨折等受伤甚至死亡的固有风险；',
    '本次为体育活动拼团，不是旅游组团；发起方不承诺全程无意外；',
    '本人确认身体健康，无心脏病、高血压等不适合滑雪的疾病；',
    '本人知晓应当购买滑雪专项意外伤害保险；',
    '本人将遵守雪场规则、听从现场工作人员提示，规范佩戴护具；',
    '因本人自身行为、装备问题、运动固有风险造成的损害，按法律规定划分责任；',
    '本人已经完整阅读并理解全部风险提示，自愿报名参加本次拼团活动。',
];

Page({
    data: {
        id: null,
        loading: true,
        error: '',
        trip: null,
        detailImages: [],
        detailPreviewUrls: [],
        options: [],
        orders: [],
        people: [],
        myOrders: [],
        selectedId: null,
        rosterCounts: { orders: 0, people: 0, paid: 0, totalAmount: '0.00' },
        paidPeople: 0,
        enrolledPeople: 0,
        detailPerson: null,
        adminName: '俱乐部管理员',
        canManage: false,
        isHost: false,
        isAdmin: false,
        userId: '',
        quantity: '1',
        realName: '',
        idCardNo: '',
        phone: '',
        genderIndex: 0,
        genderLabels: profile.GENDERS.map(item => item.label),
        profileHint: '',
        profileReady: false,
        note: '',
        totalText: '0.00',
        submitting: false,
        gate: null,
        payment: null,
        canAct: false,
        guest: false,
        actHint: '',
        isKids: false,
        isTicket: false,
        ticketFields: [],
        ticketValues: {},
        ticketAutoMap: {},
        ticketExtraParticipants: [],
        enrollment: null,
        reportShow: false,
        reportMeta: { table: '', id: 0, name: '', owner: '' },
        enrolledText: '',
        capacityFull: false,
        rosterAvatars: [],
        participants: [],
        extraParticipants: [],
        riskVisible: false,
        riskAgreed: false,
        riskLines: RISK_LINES,
    },


    onOpenReport() {
        if (this.data.canManage) {
            ui.toast('这是你发布的内容，无需举报');
            return;
        }
        this.setData({ reportShow: true });
    },

    onCloseReport() {
        this.setData({ reportShow: false });
    },

    onReportSubmitted() {
        this.setData({ reportShow: false });
        ui.success('举报已提交，管理员会尽快核实');
    },
    onLoad(options) {
        this.setData({ id: Number(options.id) || null });
    },

    // 点击活动详情图片打开全屏大图预览，支持左右切换。
    onPreviewDetailImage(event) {
        ui.previewImages(this.data.detailPreviewUrls, Number(event.currentTarget.dataset.index) || 0);
    },

    onShow() {
        this.load();
    },

    async load() {
        const id = this.data.id;
        if (!id) {
            this.setData({ loading: false, error: '缺少记录 id' });
            return;
        }
        this.setData({ loading: true, error: '' });
        const access = await guard.access();
        const userId = access.session ? access.session.user.id : '';
        // 与云端 is_admin() 保持一致：必须是 active 的管理员才能管理报名与名单。
        const isAdmin = access.isAdmin;
        // 先读取活动本身：青少年儿童（kids）活动是开放页面，未注册访客也可浏览详情与价格，
        // 但报名、收款与名单信息一律不下发，报名入口保持门禁。其余活动仍沿用详情门禁。
        const __swc10 = await Promise.all([
            api.get('trip_activities', id),
            api.list('trip_price_options', { filters: [{ column: 'trip_id', value: id }], order: 'sort_order', ascending: true, limit: 50 }),
            api.list('trip_orders', { filters: [{ column: 'trip_id', value: id }], order: 'created_at', ascending: true, limit: 100 }),
            isAdmin ? api.list('members', { limit: 200 }) : Promise.resolve({ data: [], error: null }),
            api.vpayReadiness(),
            api.wxpayReadiness(),
            api.tripEnrollment(id),
            api.tripRoster(id),
        ]);
        const tripResult = __swc10[0], optionResult = __swc10[1], orderResult = __swc10[2], memberResult = __swc10[3], vpayResult = __swc10[4], wxpayResult = __swc10[5], enrollmentResult = __swc10[6], rosterResult = __swc10[7];
        const vpayReady = !vpayResult.error && !!(vpayResult.data && vpayResult.data.ready);
        // 优先普通微信支付（线下服务，iOS 也走收银台）；未就绪时回退虚拟支付。
        const wxpayReady = !wxpayResult.error && !!(wxpayResult.data && wxpayResult.data.ready);
        const payChannel = wxpayReady ? 'wxpay' : (vpayReady ? 'vpay' : '');
        const enrollment = (!enrollmentResult.error && enrollmentResult.data) ? enrollmentResult.data : null;
        const rosterAvatars = (!rosterResult.error && rosterResult.data)
            ? await buildRosterAvatars(rosterResult.data.list) : [];
        if (tripResult.error || !tripResult.data) {
            this.setData({ loading: false, error: tripResult.error ? tripResult.error.message : '活动已不存在' });
            return;
        }
        const raw = tripResult.data;
        const isKids = !!raw.category && raw.category === 'kids';
        const isTicket = !!raw.category && raw.category === 'ticket';
        // 未审核（含访客）访问非 kids 活动：直接渲染注册 / 审核门禁，不下发任何详情。
        if (!access.canView && !isKids) {
            this.setData({
                loading: false, gate: access.gate, trip: null, detailImages: [], detailPreviewUrls: [], options: [],
                orders: [], people: [], myOrders: [], detailPerson: null,
                canAct: false, isKids: false, isTicket: false, ticketFields: [], ticketAutoMap: {},
                ticketExtraParticipants: [], guest: access.state === 'guest',
            });
            return;
        }
        const canAct = access.canView;
        const guest = access.state === 'guest';
        const actHint = guest
            ? '登录并注册会员、经管理员审核通过后即可选择价格类别并提交报名。'
            : '管理员审核通过后即可提交报名，并查看其他版块内容。';
        this.setData({ gate: null, canAct, isKids, isTicket, guest, actHint });
        // 在线支付是否真正可用：活动标记 online 且任一支付通道就绪（优先普通支付）。
        const onlineEnabled = raw.payment_method === 'online' && !!payChannel;
        const degraded = raw.payment_method === 'online' && !payChannel;
        // 报名截止：deadline 严格早于今天才算截止，截止当天仍可报名。
        // 状态标签与水印印章同口径，过期后不再显示「报名中」。
        const signupClosed = ui.isSignupClosed(raw.deadline);
        const owner = await avatarUtil.publisher(raw);
        const trip = Object.assign({}, raw, {
            statusText: signupClosed ? '已截止' : ui.statusLabel(raw.status),
            isOpen: raw.status === 'open' && !signupClosed,
            signupClosed: signupClosed,
            deadlineText: raw.deadline || '未设置',
            feeNoteText: raw.fee_note || '详见活动说明',
            itineraryText: raw.itinerary || '发起人未填写',
            detailText: raw.detail || '',
            ownerText: owner.name,
            ownerPhotoUrl: owner.photoUrl,
            ownerAvatarClass: owner.className,
            ownerGlyph: owner.glyph,
            ownerFrameClass: owner.frameClass,
        });
        const options = (optionResult.error ? [] : optionResult.data).map(row => Object.assign({}, row, {
            priceText: ui.money(row.price),
            noteText: row.note || (row.capacity ? `限 ${row.capacity} 人` : '标准报名'),
        }));
        // 云端 RLS 已限制：正式会员只能读到自己的订单，只有管理员能读到本活动全部订单。
        const memberMap = {};
        ((memberResult.error ? [] : memberResult.data) || []).forEach(row => { memberMap[row.owner_id] = row; });
        const decorated = (orderResult.error ? [] : orderResult.data)
            .map(row => Object.assign({ ownerId: row.owner_id || '' }, decorateOrder(row, raw, memberMap[row.owner_id] || {})));
        const orders = isAdmin ? decorated : [];
        // 名单只在管理员侧构建；正式会员连姓名都不会下发到页面。
        const publisher = publisherPerson(raw, memberMap[raw.owner_id], trip.title);
        const people = isAdmin ? [{
            key: 'host', roleKind: 'host', name: publisher.name,
            roleKindText: '拼团人 · 活动发布人', subText: '', statusText: '发布人',
            statusTone: 'chip-muted', orderId: null, isPaid: false,
            person: publisher,
        }].concat(orders.reduce((acc, row) => acc.concat(orderPeople(row, memberMap[row.owner_id])), [])) : [];
        const selected = options.length > 0 ? options[0].id : null;
        const rosterCounts = {
            orders: orders.length,
            people: orders.reduce((sum, row) => sum + Number(row.quantity || 1), 0),
            paid: orders.filter(row => row.isPaid).length,
            totalAmount: ui.money(orders.reduce((sum, row) => sum + Number(row.amount || 0), 0)),
        };
        const enrolledText = enrollment
            ? (enrollment.unlimited
                ? `已报名 ${enrollment.enrolled} 人 · 名额不限`
                : `已报名 ${enrollment.enrolled} / 限 ${enrollment.capacity} 人`)
            : '';
        const detailPaths = ui.parseImages(raw.detail_images);
        const detailSigned = await api.signedUrlsWithThumb(detailPaths);
        const detailImages = detailSigned.map(s => s.thumb || s.hd || s.url).filter(Boolean);
        const detailPreviewUrls = detailSigned.map(s => s.hd || s.url).filter(Boolean);
        const patch = {
            loading: false,
            trip,
            detailImages,
            detailPreviewUrls,
            options,
            orders,
            people,
            rosterCounts,
            enrollment,
            enrolledText,
            paidPeople: enrollment ? (Number(enrollment.paid) || 0) : 0,
            enrolledPeople: enrollment ? (Number(enrollment.enrolled) || 0) : 0,
            capacityFull: !!(enrollment && enrollment.full),
            rosterAvatars,
            detailPerson: null,
            myOrders: decorated.filter(row => row.owner_id === userId),
            selectedId: selected,
            userId,
            vpayReady,
            wxpayReady,
            payChannel,
            onlineEnabled,
            isAdmin,
            adminName: (access.member && access.member.display_name) || '俱乐部管理员',
            isHost: !!userId && raw.owner_id === userId,
            canManage: isAdmin,
            reportMeta: { table: 'trip_activities', id: id, name: raw.title || '这条活动', owner: raw.owner_id || '' },
            payment: {
                methodText: payment.methodLabel(raw.payment_method, degraded),
                channelText: payment.channelLabel(payment.effectiveMethod(raw.payment_method)),
                degraded,
                requestedOnline: raw.payment_method === 'online',
            },
        };
        // 报名表单自动带入本人云端实名资料；用户已经手动输入的内容不被覆盖。
        if (access.member) {
            const values = profile.signupValues(access.member);
            patch.realName = this.data.realName || values.realName;
            patch.idCardNo = this.data.idCardNo || values.idCardNo;
            patch.phone = this.data.phone || values.phone;
            if (!this.data.genderIndex && values.gender) {
                patch.genderIndex = Math.max(0, profile.GENDERS.findIndex(item => item.value === values.gender));
            }
            patch.profileReady = profile.isComplete(access.member);
            patch.profileHint = profile.completenessText(access.member);
        }
        // 雪票活动：按管理员配置的字段渲染报名表单，档案已有自动调用，没有的需手填补足。
        if (isTicket) {
            const config = profile.parseSignupFields(raw.signup_fields);
            const fields = config.length ? config : profile.defaultSignupFields();
            const autoMap = profile.signupFieldAutoMap(fields, access.member);
            patch.ticketAutoMap = autoMap;
            patch.ticketFields = profile.buildSignupFieldsFromAuto(fields, autoMap, this.data.ticketValues);
        } else {
            patch.ticketFields = [];
        }
        // 青少年儿童活动：报名人（孩子）默认第一条空行，由家长（联系人）逐条填写。
        if (isKids && this.data.participants.length === 0) {
            patch.participants = [this.blankParticipant()];
        }
        this.setData(patch);
        this.updateTotal();
    },

    blankParticipant() {
        return { name: '', idCardNo: '', phone: '', genderIndex: -1 };
    },

    // 报名人数：雪票=本人 1 + 额外报名人员数；儿童活动=孩子数；其余=本人 1 + 额外报名人数。
    signupCount() {
        if (this.data.isTicket) return 1 + (this.data.ticketExtraParticipants || []).length;
        if (this.data.isKids) return (this.data.participants || []).length;
        return 1 + (this.data.extraParticipants || []).length;
    },

    updateTotal() {
        const option = this.data.options.find(row => row.id === this.data.selectedId);
        const count = this.signupCount();
        const unit = option ? Number(option.price || 0) : 0;
        this.setData({ totalText: ui.money(unit * count), quantity: count });
    },

    onSelectOption(event) {
        this.setData({ selectedId: Number(event.currentTarget.dataset.id) });
        this.updateTotal();
    },
    onQuantityInput(event) {
        this.setData({ quantity: event.detail.value });
        this.updateTotal();
    },
    onRealNameInput(event) { this.setData({ realName: event.detail.value }); },
    onIdCardInput(event) { this.setData({ idCardNo: event.detail.value }); },
    onPhoneInput(event) { this.setData({ phone: event.detail.value }); },
    onGenderChange(event) { this.setData({ genderIndex: Number(event.detail.value) }); },
    onNoteInput(event) { this.setData({ note: event.detail.value }); },

    // 雪票报名信息：档案没有的项目由报名人手动输入或选择，必须补齐才能提交。
    onTicketFieldInput(event) {
        const key = event.currentTarget.dataset.key;
        const value = event.detail.value;
        const fields = (this.data.ticketFields || []).map(item => item.key === key
            ? Object.assign({}, item, { value, display: value }) : item);
        const ticketValues = Object.assign({}, this.data.ticketValues, { [key]: value });
        this.setData({ ticketFields: fields, ticketValues });
    },
    onTicketFieldPick(event) {
        const key = event.currentTarget.dataset.key;
        const index = Number(event.detail.value);
        const field = (this.data.ticketFields || []).find(item => item.key === key);
        if (!field) return;
        const display = (field.options || [])[index] || '';
        let value = display;
        if (field.type === 'gender') {
            const found = profile.GENDERS.find(item => item.label === display);
            value = found ? found.value : '';
        } else if (field.type === 'level') {
            const found = ui.LEVELS.find(item => item.label === display);
            value = found ? found.value : '';
        }
        const fields = (this.data.ticketFields || []).map(item => item.key === key
            ? Object.assign({}, item, { value, display, pickerIndex: index }) : item);
        const ticketValues = Object.assign({}, this.data.ticketValues, { [key]: value });
        this.setData({ ticketFields: fields, ticketValues });
    },

    // 雪票增加报名人员：第二人起不调用当前会员档案，按同一套配置字段逐项手填。
    onAddTicketParticipant() {
        const fields = profile.buildSignupFieldsFromAuto(this.data.ticketFields, {}, {});
        const list = (this.data.ticketExtraParticipants || []).concat([{ values: {}, fields }]);
        if (list.length >= 49) {
            ui.toast('单次最多增加 49 名报名人员');
            return;
        }
        this.setData({ ticketExtraParticipants: list });
        this.updateTotal();
    },
    onRemoveTicketParticipant(event) {
        const index = Number(event.currentTarget.dataset.index);
        const list = (this.data.ticketExtraParticipants || []).filter((row, i) => i !== index);
        this.setData({ ticketExtraParticipants: list });
        this.updateTotal();
    },
    onTicketParticipantInput(event) {
        const index = Number(event.currentTarget.dataset.index);
        const key = event.currentTarget.dataset.key;
        const value = event.detail.value;
        const list = (this.data.ticketExtraParticipants || []).map((row, i) => {
            if (i !== index) return row;
            const fields = (row.fields || []).map(item => item.key === key
                ? Object.assign({}, item, { value, display: value }) : item);
            const values = Object.assign({}, row.values, { [key]: value });
            return { values, fields };
        });
        this.setData({ ticketExtraParticipants: list });
    },
    onTicketParticipantPick(event) {
        const index = Number(event.currentTarget.dataset.index);
        const key = event.currentTarget.dataset.key;
        const pickIndex = Number(event.detail.value);
        const list = (this.data.ticketExtraParticipants || []).map((row, i) => {
            if (i !== index) return row;
            const field = (row.fields || []).find(item => item.key === key);
            if (!field) return row;
            const display = (field.options || [])[pickIndex] || '';
            let value = display;
            if (field.type === 'gender') {
                const found = profile.GENDERS.find(item => item.label === display);
                value = found ? found.value : '';
            } else if (field.type === 'level') {
                const found = ui.LEVELS.find(item => item.label === display);
                value = found ? found.value : '';
            }
            const fields = (row.fields || []).map(item => item.key === key
                ? Object.assign({}, item, { value, display, pickerIndex: pickIndex }) : item);
            const values = Object.assign({}, row.values, { [key]: value });
            return { values, fields };
        });
        this.setData({ ticketExtraParticipants: list });
    },

    // ---- 青少年儿童活动：家长为多名儿童报名（一个孩子一条报名人记录）----
    onParticipantInput(event) {
        const index = Number(event.currentTarget.dataset.index);
        const field = event.currentTarget.dataset.field;
        const participants = this.data.participants.map((row, i) =>
            i === index ? Object.assign({}, row, { [field]: event.detail.value }) : row);
        this.setData({ participants });
    },

    onParticipantGender(event) {
        const index = Number(event.currentTarget.dataset.index);
        const participants = this.data.participants.map((row, i) =>
            i === index ? Object.assign({}, row, { genderIndex: Number(event.detail.value) }) : row);
        this.setData({ participants });
    },

    onAddParticipant() {
        const participants = this.data.participants.concat([this.blankParticipant()]);
        this.setData({ participants });
        this.updateTotal();
    },

    onRemoveParticipant(event) {
        const index = Number(event.currentTarget.dataset.index);
        if (this.data.participants.length <= 1) {
            ui.toast('至少保留一名报名儿童');
            return;
        }
        const participants = this.data.participants.filter((row, i) => i !== index);
        this.setData({ participants });
        this.updateTotal();
    },

    // ---- 普通活动：为未使用小程序的人增加报名人员（一条订单多人，整单一次付）----
    onExtraInput(event) {
        const index = Number(event.currentTarget.dataset.index);
        const field = event.currentTarget.dataset.field;
        const extraParticipants = this.data.extraParticipants.map((row, i) =>
            i === index ? Object.assign({}, row, { [field]: event.detail.value }) : row);
        this.setData({ extraParticipants });
    },

    onExtraGender(event) {
        const index = Number(event.currentTarget.dataset.index);
        const extraParticipants = this.data.extraParticipants.map((row, i) =>
            i === index ? Object.assign({}, row, { genderIndex: Number(event.detail.value) }) : row);
        this.setData({ extraParticipants });
    },

    onAddExtra() {
        const extraParticipants = this.data.extraParticipants.concat([this.blankParticipant()]);
        if (extraParticipants.length >= 49) {
            ui.toast('单条报名最多 50 人');
            return;
        }
        this.setData({ extraParticipants });
        this.updateTotal();
    },

    onRemoveExtra(event) {
        const index = Number(event.currentTarget.dataset.index);
        const extraParticipants = this.data.extraParticipants.filter((row, i) => i !== index);
        this.setData({ extraParticipants });
        this.updateTotal();
    },

    // 汇总全部报名人（本人 + 额外人员），每项 {name, idCardNo, phone, gender}。
    allSigners() {
        const signers = [{
            name: (this.data.realName || '').trim(),
            idCardNo: profile.normalizeIdCard(this.data.idCardNo),
            phone: (this.data.phone || '').trim(),
            gender: (profile.GENDERS[this.data.genderIndex] || {}).value || '',
        }];
        (this.data.extraParticipants || []).forEach(row => {
            signers.push({
                name: (row.name || '').trim(),
                idCardNo: profile.normalizeIdCard(row.idCardNo),
                phone: (row.phone || '').trim(),
                gender: (profile.GENDERS[row.genderIndex] || {}).value || '',
            });
        });
        return signers;
    },

    // 一键调用会员档案里的姓名 / 证件号 / 手机号 / 性别，省去重复填写。
    async onUseProfile() {
        const member = await api.ensureMember();
        if (!member) {
            ui.toast('请先登录并注册会员');
            return;
        }
        const values = profile.signupValues(member);
        if (this.data.isTicket) {
            const autoMap = profile.signupFieldAutoMap(this.data.ticketFields, member);
            const fields = profile.buildSignupFieldsFromAuto(this.data.ticketFields, autoMap, this.data.ticketValues);
            this.setData({ ticketAutoMap: autoMap, ticketFields: fields });
            ui.toast(profile.validateSignupFields(fields) ? '已带入会员档案资料，请补全其余项' : '已带入你的实名资料');
            return;
        }
        this.setData({
            realName: values.realName,
            idCardNo: values.idCardNo,
            phone: values.phone,
            genderIndex: Math.max(0, profile.GENDERS.findIndex(item => item.value === values.gender)),
            profileReady: profile.isComplete(member),
            profileHint: profile.completenessText(member),
        });
        ui.toast(profile.isComplete(member) ? '已带入你的实名资料' : '已带入已填写的资料，请补全其余项');
    },

    onEditProfile() {
        wx.navigateTo({ url: '/pages/member-edit/member-edit' });
    },

    onLogin() {
        if (this.data.guest) {
            wx.navigateTo({ url: '/pages/login/login' });
            return;
        }
        wx.switchTab({ url: '/pages/mine/mine' });
    },

    onClosePerson() {
        this.setData({ detailPerson: null });
    },

    // 「已报名人员」头像墙：仅管理员点头像可查看该报名人名下的实名报名信息。
    // 头像墙本身匿名公开；普通会员点击只提示无权限，且前端根本没有实名数据可展示。
    onOpenRosterAvatar(event) {
        if (!this.data.isAdmin) {
            // 普通会员点头像查看大图，不开放报名实名资料；无照片时保留原权限提示。
            const item = (this.data.rosterAvatars || [])[Number(event.currentTarget.dataset.index)];
            if (item && item.photoUrl) {
                this.onPreviewAvatar({ currentTarget: { dataset: { url: item.photoUrl } } });
                return;
            }
            ui.toast('仅俱乐部管理员可查看报名信息');
            return;
        }
        const ownerId = event.currentTarget.dataset.ownerId;
        if (!ownerId) return;
        const rows = (this.data.people || []).filter(row => row.roleKind === 'signup' && row.ownerId === ownerId);
        if (!rows.length) return;
        const sections = rows.map((row, i) => ({
            key: row.key,
            title: person.detailTitle(row.roleKind, row.name) + (rows.length > 1 ? `（${i + 1}/${rows.length}）` : ''),
            lines: person.detailLines(row.person, true),
        }));
        const first = rows[0];
        this.setData({
            detailPerson: {
                title: `报名信息 · ${first.name || '雪友'}`,
                hint: rows.length > 1
                    ? `该雪友本次报名 ${rows.length} 人，以下为全部报名人资料`
                    : '俱乐部管理员可查看完整资料与订单信息',
                sections,
            },
        });
    },

    // 单活动名单：只取本活动的订单，三个工作表与全站台账一致，便于直接用于保险名单。
    buildSheets() {
        return roster.buildOrderSheets({
            rows: this.data.orders,
            adminName: this.data.adminName,
            scopeText: `本活动：${(this.data.trip && this.data.trip.title) || '活动'} / 全部报名订单`,
            emptyText: '本活动暂无报名记录',
            source: '本活动报名订单快照 + 会员实名档案',
            usage: '单活动报名名单 / 保险名单 / 收款核对',
        });
    },

    exportNames() {
        const title = safeFileName(this.data.trip && this.data.trip.title);
        return { prefix: `trip_${this.data.id}_members`, label: `${title}_活动报名名单` };
    },

    // 同步写文件并在点击手势内调用系统预览/转发，避免异步断点导致微信拒绝转发。
    onExportRoster() {
        if (!this.data.orders.length) {
            ui.toast('本活动暂无报名记录');
            return;
        }
        const names = this.exportNames();
        try {
            exporter.downloadWorkbookSync(this.buildSheets(), names.prefix, names.label);
        } catch (error) {
            ui.toast(error.message || '导出名单失败');
        }
    },

    onShareRoster() {
        if (!this.data.orders.length) {
            ui.toast('本活动暂无报名记录');
            return;
        }
        const names = this.exportNames();
        try {
            exporter.shareWorkbookSync(this.buildSheets(), names.prefix, names.label);
        } catch (error) {
            ui.toast(error.message || '导出名单失败');
        }
    },

    onCopyRoster() {
        if (!this.data.orders.length) {
            ui.toast('本活动暂无报名记录');
            return;
        }
        exporter.copySheet(this.buildSheets()[0]);
        ui.toast('本活动名单已复制，可直接粘贴到 Excel');
    },

    // 联系人（家长）与报名人（孩子）校验，返回错误文案或空串。
    validateForm() {
        // 雪票活动：每位报名人逐项校验管理员配置的信息，档案缺失未补足的阻止报名。
        if (this.data.isTicket) {
            const invalid = profile.validateSignupFields(this.data.ticketFields || []);
            if (invalid) return invalid;
            const extras = this.data.ticketExtraParticipants || [];
            for (let i = 0; i < extras.length; i++) {
                const fields = profile.buildSignupFieldsFromAuto(this.data.ticketFields, {}, extras[i].values);
                const extraInvalid = profile.validateSignupFields(fields);
                if (extraInvalid) return `报名人员 ${i + 2}：${extraInvalid}`;
            }
            return '';
        }
        const realName = this.data.realName.trim();
        const idCardNo = profile.normalizeIdCard(this.data.idCardNo);
        const phone = this.data.phone.trim();
        const gender = (profile.GENDERS[this.data.genderIndex] || {}).value || '';
        const invalid = !gender ? '请选择性别（男 / 女）'
            : profile.validateRealName(realName)
                || profile.validatePhone(phone)
                || profile.validateIdCard(idCardNo);
        if (invalid) return invalid;
        if (this.data.isKids) {
            const rows = this.data.participants || [];
            if (rows.length < 1) return '请至少填写一名报名儿童';
            for (let i = 0; i < rows.length; i++) {
                const row = rows[i];
                const childGender = (profile.GENDERS[row.genderIndex] || {}).value || '';
                const childInvalid = !childGender ? `请为第 ${i + 1} 名儿童选择性别`
                    : profile.validateRealName((row.name || '').trim())
                        || profile.validateIdCard(profile.normalizeIdCard(row.idCardNo));
                if (childInvalid) return `第 ${i + 1} 名儿童：${childInvalid}`;
            }
        } else {
            const extras = this.data.extraParticipants || [];
            for (let i = 0; i < extras.length; i++) {
                const row = extras[i];
                const exGender = (profile.GENDERS[row.genderIndex] || {}).value || '';
                const exInvalid = !exGender ? `请选择第 ${i + 2} 位报名人员的性别`
                    : profile.validateRealName((row.name || '').trim())
                        || profile.validateIdCard(profile.normalizeIdCard(row.idCardNo))
                        || (row.phone ? profile.validatePhone((row.phone || '').trim()) : '');
                if (exInvalid) return `第 ${i + 2} 位报名人员：${exInvalid}`;
            }
        }
        return '';
    },

    async onSubmit() {
        if (this.data.trip && this.data.trip.signupClosed) {
            ui.toast('报名已截止');
            return;
        }
        if (!(await guard.requireAction())) return;
        const option = this.data.options.find(row => row.id === this.data.selectedId);
        if (!option) {
            ui.toast('请先选择价格类别');
            return;
        }
        const invalid = this.validateForm();
        if (invalid) {
            ui.toast(invalid);
            return;
        }
        // 名额校验：建单即占位，报名人数不得超出剩余名额（服务端下单也会再校验一次防超卖）。
        const enrollment = this.data.enrollment;
        if (enrollment && !enrollment.unlimited) {
            const count = this.signupCount();
            if (enrollment.full || count > enrollment.remaining) {
                ui.toast(enrollment.remaining > 0
                    ? `剩余名额仅 ${enrollment.remaining} 人，本次报名 ${count} 人超出上限`
                    : '本活动名额已满');
                return;
            }
        }
        // 表单校验通过后才弹风险告知书；真正的落库由确认按钮 onAgreeRisk 完成。
        this.setData({ riskVisible: true, riskAgreed: false });
    },

    onRiskToggle() {
        this.setData({ riskAgreed: !this.data.riskAgreed });
    },

    onCloseRisk() {
        this.setData({ riskVisible: false, riskAgreed: false });
    },

    // 组装一条订单快照：contact 为家长（联系人），participant 为实际报名人（孩子）。
    buildOrder(option, participant, contact, quantity, signers) {
        const count = Number(quantity) || 1;
        const people = Array.isArray(signers) && signers.length ? signers
            : [{ name: participant.name, idCardNo: participant.idCardNo, phone: participant.phone, gender: participant.gender }];
        return {
            trip_id: this.data.id,
            option_id: option.id,
            option_name: option.name,
            unit_price: Number(option.price || 0),
            quantity: count,
            amount: Number(option.price || 0) * count,
            contact_name: contact.name,
            contact_phone: contact.phone,
            participant_name: participant.name,
            participant_id_card: participant.idCardNo || null,
            participant_phone: participant.phone || contact.phone,
            participant_gender: participant.gender,
            participants_json: JSON.stringify(people),
            note: this.data.note.trim(),
            status: 'pending',
            payment_method: payment.effectiveMethod(this.data.trip.payment_method),
            out_trade_no: payment.buildOutTradeNo(`T${this.data.id}`),
            payment_note: this.data.payment.degraded ? '报名已登记，待管理员确认' : '',
        };
    },

    async onAgreeRisk() {
        if (this.data.submitting) return;
        // 风险弹窗打开期间可能跨过截止零点，确认时再校验一次，防止过期提交。
        if (this.data.trip && this.data.trip.signupClosed) {
            this.onCloseRisk();
            ui.toast('报名已截止');
            return;
        }
        if (!this.data.riskAgreed) {
            ui.toast('请先阅读并勾选「我已阅读并自愿承担以上风险」');
            return;
        }
        // 弹窗打开期间页面可能重新加载，这里再取一次价格档位，避免凭空下单。
        const option = this.data.options.find(row => row.id === this.data.selectedId);
        if (!option || !this.data.trip) {
            this.onCloseRisk();
            ui.toast('价格类别已变化，请重新选择');
            return;
        }
        const invalid = this.validateForm();
        if (invalid) {
            this.onCloseRisk();
            ui.toast(invalid);
            return;
        }
        let realName = this.data.realName.trim();
        let phone = this.data.phone.trim();
        let contact = { name: realName, phone };
        let ticketSnapshot = '';
        let ticketSnapshots = null;
        if (this.data.isTicket) {
            // 雪票：第一人档案已有字段自动带入，其余报名人按同一套配置逐项手填，每人一份快照。
            const firstFields = profile.buildSignupFieldsFromAuto(this.data.ticketFields, this.data.ticketAutoMap || {}, this.data.ticketValues);
            const firstInvalid = profile.validateSignupFields(firstFields);
            if (firstInvalid) {
                this.onCloseRisk();
                ui.toast(firstInvalid);
                return;
            }
            const snapshots = [profile.signupFieldSnapshot(firstFields)];
            const extras = this.data.ticketExtraParticipants || [];
            for (let i = 0; i < extras.length; i++) {
                const fields = profile.buildSignupFieldsFromAuto(this.data.ticketFields, {}, extras[i].values);
                const extraInvalid = profile.validateSignupFields(fields);
                if (extraInvalid) {
                    this.onCloseRisk();
                    ui.toast(`报名人员 ${i + 2}：${extraInvalid}`);
                    return;
                }
                snapshots.push(profile.signupFieldSnapshot(fields));
            }
            ticketSnapshots = snapshots;
            const byKey = {};
            firstFields.forEach(item => { byKey[item.key] = item; });
            if (byKey.real_name) realName = byKey.real_name.value;
            if (byKey.phone) phone = byKey.phone.value;
            contact = { name: realName, phone };
            ticketSnapshot = JSON.stringify(snapshots);
        }
        this.setData({ riskVisible: false, submitting: true });
        // 青少年儿童活动：一名儿童一条订单，名单与导出天然按人逐行；家长作为联系人。
        if (this.data.isKids) {
            const ordersToCreate = (this.data.participants || []).map(row => this.buildOrder(option, {
                name: (row.name || '').trim(),
                idCardNo: profile.normalizeIdCard(row.idCardNo),
                phone: (row.phone || '').trim(),
                gender: (profile.GENDERS[row.genderIndex] || {}).value || '',
            }, contact));
            const results = [];
            for (let i = 0; i < ordersToCreate.length; i++) {
                results.push(await api.create('trip_orders', ordersToCreate[i]));
            }
            const failed = results.find(row => row.error);
            this.setData({ submitting: false });
            if (failed) {
                ui.toast(failed.error.message);
                return;
            }
            ui.success(`已为 ${ordersToCreate.length} 名儿童报名，请联系俱乐部管理员完成付款确认`);
            this.setData({ note: '', riskAgreed: false, participants: [this.blankParticipant()] });
            this.load();
            return;
        }
        // 普通活动：本人 + 额外报名人共用一条订单，整单按人数计费一次付清；雪票按配置字段每人一份快照。
        let idCardNo = profile.normalizeIdCard(this.data.idCardNo);
        let gender = (profile.GENDERS[this.data.genderIndex] || {}).value || '';
        let signers = this.allSigners();
        if (this.data.isTicket) {
            signers = (ticketSnapshots || []).map(fields => {
                const byKey = {};
                fields.forEach(item => { byKey[item.key] = item; });
                return {
                    name: byKey.real_name ? byKey.real_name.value : realName,
                    idCardNo: byKey.id_card_no ? profile.normalizeIdCard(byKey.id_card_no.value) : '',
                    phone: byKey.phone ? byKey.phone.value : phone,
                    gender: byKey.gender ? byKey.gender.value : '',
                    fields,
                };
            });
            if (signers.length) {
                idCardNo = signers[0].idCardNo;
                gender = signers[0].gender;
            }
        }
        const quantity = signers.length;

        // 在线支付：服务端定价建单 + 拉起收银台；能力未就绪或 kids 活动仍走原线下流程。
        if (this.data.onlineEnabled && !this.data.isKids) {
            const payload = {
                trip_id: this.data.id,
                option_id: option.id,
                quantity,
                participants: signers,
                contact_name: contact.name,
                contact_phone: contact.phone,
                participant_name: realName,
                participant_id_card: idCardNo || null,
                participant_phone: phone,
                participant_gender: gender,
                signup_fields_json: ticketSnapshot,
                note: this.data.note.trim(),
            };
            // 优先普通微信支付（线下服务，iOS 无需苹果 IAP）；未就绪回退虚拟支付。
            const useWxpay = this.data.payChannel === 'wxpay';
            const orderResult = useWxpay ? await api.wxpayOrder(payload) : await api.vpayOrder(payload);
            const payCredential = useWxpay ? (orderResult.data && orderResult.data.payParams) : (orderResult.data && orderResult.data.payData);
            if (orderResult.error || !orderResult.data || !payCredential) {
                this.setData({ submitting: false });
                ui.toast((orderResult.error && orderResult.error.message) || '下单失败，请稍后再试');
                return;
            }
            const payResult = useWxpay
                ? await payment.requestWxPay(payCredential)
                : await payment.requestVirtualPay(payCredential);
            this.setData({ submitting: false });
            if (!payResult.ok) {
                ui.toast(payResult.reason || '支付未完成，订单已保留，可联系管理员处理');
                this.setData({ riskAgreed: false });
                this.load();
                return;
            }
            // 前端 success 不作为发货依据；普通支付先让服务端主动查单兜底（回调可能延迟），再轮询订单状态。
            const orderId = orderResult.data.order && orderResult.data.order.id;
            if (useWxpay && orderId) await api.wxpayQuery(orderId);
            const paid = await this.waitOrderPaid(orderId);
            ui.success(paid ? `支付成功，${quantity} 人报名生效` : '已发起支付，到账状态请稍后在报名列表中查看');
            this.setData({ note: '', riskAgreed: false, extraParticipants: [], ticketExtraParticipants: [] });
            this.load();
            return;
        }

        const order = this.buildOrder(option, {
            name: realName, idCardNo, phone, gender,
        }, contact, quantity, signers);
        if (ticketSnapshot) order.signup_fields_json = ticketSnapshot;
        const result = await api.create('trip_orders', order);
        this.setData({ submitting: false });
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success(`报名成功（${quantity} 人），请联系俱乐部管理员完成付款确认`);
        this.setData({ note: '', riskAgreed: false, extraParticipants: [] });
        this.load();
    },

    // 支付完成后轮询订单状态：最多约 6 秒（6 次 × 1 秒），后端收到推送会把订单标为 paid。
    async waitOrderPaid(orderId) {
        if (!orderId) return false;
        for (let i = 0; i < 6; i += 1) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            const result = await api.get('trip_orders', orderId);
            if (!result.error && result.data && result.data.payment_status === 'paid') return true;
        }
        return false;
    },

    async onSubmitPaymentNote(event) {
        const id = Number(event.currentTarget.dataset.id);
        const note = await promptText('提交付款信息', '转账单号 / 付款时间 / 备注');
        if (note === null) return;
        if (!note) {
            ui.toast('请填写付款信息');
            return;
        }
        const result = await api.update('trip_orders', id, { payment_note: note });
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('付款信息已提交');
        this.load();
    },

    async onCancelOrder(event) {
        const id = Number(event.currentTarget.dataset.id);
        const order = this.data.myOrders.find(row => row.id === id);
        if (order && order.isPaid) {
            ui.toast('已支付订单请联系管理员处理');
            return;
        }
        const agreed = await ui.confirm('确定取消这笔订单吗？', '取消订单');
        if (!agreed) return;
        const result = await api.remove('trip_orders', id);
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已取消');
        this.load();
    },

    async onRefresh() {
        await this.load();
        if (this.data.gate) ui.toast('仍在审核中，请稍后再试');
        else ui.success('审核已通过，已解锁全部功能');
    },

    onEdit() {
        wx.navigateTo({ url: `/pages/trip-edit/trip-edit?id=${this.data.id}` });
    },

    async onToggleOfficial() {
        const next = !this.data.trip.is_official;
        const result = await api.update('trip_activities', this.data.id, { is_official: next });
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success(next ? '已标记为官方活动' : '已取消官方标记');
        this.load();
    },

    async onDelete() {
        const agreed = await ui.confirm('删除后不可恢复，价格档位与报名订单也会一并清除。', '删除活动');
        if (!agreed) return;
        const result = await api.remove('trip_activities', this.data.id);
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已删除');
        setTimeout(() => wx.navigateBack(), 700);
    },
});
