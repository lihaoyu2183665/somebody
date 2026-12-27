const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const avatarUtil = require('../../utils/avatar');

function createdText(value) {
    if (!value) return '';
    const date = new Date(value);
    if (isNaN(date.getTime())) return '';
    const pad = number => (number < 10 ? `0${number}` : `${number}`);
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function genderText(gender) {
    return gender === 'male' ? '男' : gender === 'female' ? '女' : '未填写';
}

// 头像墙项：打码昵称 + 真实头像（或默认首字）+ 性别修饰圈。
// 昵称来自后端 roster 已打码；性别仅用于着色，不涉及实名信息。
async function buildWallAvatars(list) {
    return Promise.all((list || []).map(async row => {
        const info = await avatarUtil.resolve(row.avatar || '', row.nickname || '雪友');
        return {
            key: row.key,
            nickname: row.nickname || '雪友',
            fullNickname: row.fullNickname || row.nickname || '雪友',
            // 发起人 / 管理员可见的报名人手机号（后端 roster 已按权限放行）。
            phone: row.phone || row.contact || '未填写',
            contact: row.contact || row.phone || '未填写',
            genderText: genderText(row.gender),
            people: row.people || 1,
            peopleText: `${row.people || 1} 人`,
            photoUrl: info.photoUrl || '',
            avatarClass: info.className || '',
            frameClass: avatarUtil.frameClass(row.frame),
            glyph: info.glyph || '雪',
            ringClass: row.gender === 'male' ? 'roster-ring-male'
                : row.gender === 'female' ? 'roster-ring-female' : 'roster-ring-default',
        };
    }));
}

Page({
    data: {
        id: null,
        loading: true,
        error: '',
        post: null,
        wallAvatars: [],
        signupPeople: 0,
        canManage: false,
        isAdmin: false,
        isHost: false,
        canSeeRoster: false,
        canJoin: false,
        joined: false,
        joining: false,
        userId: '',
        gate: null,
        detailPerson: null,
        reportShow: false,
        reportMeta: { table: '', id: 0, name: '', owner: '' },
    },

    onLoad(options) {
        this.setData({ id: Number(options.id) || null });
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
        if (!access.canView) {
            this.setData({
                loading: false, gate: access.gate, post: null,
                wallAvatars: [], signupPeople: 0, detailPerson: null,
            });
            return;
        }
        this.setData({ gate: null });
        const userId = access.session ? access.session.user.id : '';
        const isAdmin = access.isAdmin;
        const postFilter = [{ column: 'post_id', value: id }];
        // 报名人员名单只对发起人 / 管理员开放；普通会员只读自己的报名记录用于判断是否已加入。
        const __swc2 = await Promise.all([
            api.get('carpool_posts', id),
            api.list('carpool_signups', {
                filters: postFilter.concat([{ column: 'owner_id', value: userId }]), limit: 1,
            }),
        ]);
        const postResult = __swc2[0], mineResult = __swc2[1];
        if (postResult.error || !postResult.data) {
            this.setData({ loading: false, error: postResult.error ? postResult.error.message : '这条信息已不存在' });
            return;
        }
        const raw = postResult.data;
        const isHost = !!userId && raw.owner_id === userId;
        const canSeeRoster = isAdmin || isHost;
        const canJoin = !isHost && !isAdmin;
        const joined = !mineResult.error && !!(mineResult.data && mineResult.data.length);
        // 滑雪搭子截止：出发日期已过或拼满人数，状态标签与印章同口径。
        const signupClosed = ui.isCarpoolClosed(raw.depart_time, raw.enrolled, raw.seats);
        const owner = await avatarUtil.publisher(raw);
        const post = Object.assign({}, raw, {
            kindText: ui.kindLabel(raw.kind),
            statusText: signupClosed ? '已截止' : ui.statusLabel(raw.status),
            isOpen: raw.status === 'open' && !signupClosed,
            signupClosed: signupClosed,
            returnPlaceText: raw.return_place || '同出发地',
            resortText: raw.resort || '待定',
            feeRuleText: raw.fee_rule || '费用面议',
            itineraryText: raw.itinerary || '发起人未填写',
            contactText: raw.contact || '报名后与发起人联系',
            ownerText: owner.name,
            ownerPhotoUrl: owner.photoUrl,
            ownerAvatarClass: owner.className,
            ownerGlyph: owner.glyph,
            ownerFrameClass: owner.frameClass,
            ownerGenderText: genderText(raw.ownerGender || ''),
            ownerPhone: raw.ownerPhone || '',
            createdText: createdText(raw.created_at),
            // 报名人数进度对所有访客可见，人员名单仍仅限发起人/管理员。
            enroll: ui.enrollmentProgress(raw.enrolled, raw.seats),
        });

        let wallAvatars = [];
        let signupPeople = 0;
        if (canSeeRoster) {
            const rosterResult = await api.carpoolRoster(id);
            if (!rosterResult.error && rosterResult.data) {
                wallAvatars = await buildWallAvatars(rosterResult.data.list);
                signupPeople = rosterResult.data.totalPeople || 0;
            }
        }
        this.setData({
            loading: false,
            post,
            wallAvatars,
            signupPeople,
            joined,
            userId,
            isAdmin,
            isHost,
            canSeeRoster,
            canJoin,
            canManage: isAdmin || isHost,
            detailPerson: null,
            reportMeta: { table: 'carpool_posts', id: id, name: post.title || '这条搭子信息', owner: raw.owner_id || '' },
        });
    },

    // 一键加入：服务端用本人会员档案（昵称/性别/联系方式）报名，前端不传个人信息。
    async onJoin() {
        if (!(await guard.requireAction())) return;
        if (this.data.joined) {
            ui.toast('你已经报名过了');
            return;
        }
        if (this.data.post && this.data.post.signupClosed) {
            ui.toast('报名已截止');
            return;
        }
        if (!this.data.post || !this.data.post.isOpen) {
            ui.toast('这条信息已停止报名');
            return;
        }
        this.setData({ joining: true });
        const result = await api.carpoolJoin(this.data.id);
        this.setData({ joining: false });
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('报名成功');
        this.load();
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

    // 发布者行：无论管理员还是正式用户，点击头像都只展示性别、昵称、手机号三项。
    onOwnerTap() {
        this.onOpenOwner();
    },

    // 发布者三项资料；弹窗内头像可点击看大图，不展示实名/证件/角色等完整档案。
    onOpenOwner() {
        const post = this.data.post;
        if (!post) return;
        const nickname = post.ownerText || '雪友';
        this.setData({
            detailPerson: {
                title: `发布者 · ${nickname}`,
                hint: '仅展示性别、昵称与手机号；点击头像可查看大图',
                displayName: nickname,
                avatarPhotoUrl: post.ownerPhotoUrl || '',
                avatarClass: post.ownerAvatarClass || '',
                glyph: post.ownerGlyph || '雪',
                frameClass: post.ownerFrameClass || '',
                lines: [
                    { key: '性别', value: post.ownerGenderText || '未填写', color: '#374D62' },
                    { key: '昵称', value: nickname, color: '#374D62' },
                    { key: '手机号', value: post.ownerPhone || '未填写', color: '#374D62' },
                ],
            },
        });
    },

    // 头像墙点头像：发起人/管理员统一只展示性别、昵称、手机号三项，不展示完整会员档案。
    onOpenWallAvatar(event) {
        const key = event.currentTarget.dataset.key;
        const item = this.data.wallAvatars.find(row => row.key === key);
        if (!item) return;
        this.setData({
            detailPerson: {
                title: `报名人 · ${item.nickname}`,
                hint: '仅展示性别、昵称与手机号；点击头像可查看大图',
                displayName: item.fullNickname,
                avatarPhotoUrl: item.photoUrl,
                avatarClass: item.avatarClass,
                glyph: item.glyph,
                frameClass: item.frameClass,
                lines: [
                    { key: '性别', value: item.genderText, color: '#374D62' },
                    { key: '昵称', value: item.fullNickname, color: '#374D62' },
                    { key: '手机号', value: item.phone || item.contact, color: '#374D62' },
                ],
            },
        });
    },

    onClosePerson() {
        this.setData({ detailPerson: null });
    },

    onEdit() {
        wx.navigateTo({ url: `/pages/carpool-edit/carpool-edit?id=${this.data.id}` });
    },

    async onDelete() {
        const agreed = await ui.confirm('删除后不可恢复，相关报名记录也会一并清除。', '删除信息');
        if (!agreed) return;
        const result = await api.remove('carpool_posts', this.data.id);
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已删除');
        setTimeout(() => wx.navigateBack(), 700);
    },

    async onRefresh() {
        await this.load();
        if (this.data.gate) ui.toast('仍在审核中，请稍后再试');
        else ui.success('已刷新');
    },
});
