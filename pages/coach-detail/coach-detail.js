const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const avatarUtil = require('../../utils/avatar');

function decorateBooking(row) {
    return Object.assign({}, row, {
        ownerText: row.owner_name || '雪友',
        slotText: row.slot_text || '已选时段',
        contactText: row.contact_name || '未填写',
        levelText: ui.levelLabel(row.level),
        noteText: row.note || '无备注',
        statusText: ui.statusLabel(row.status),
    });
}

Page({
    data: {
        id: null,
        loading: true,
        error: '',
        coach: null,
        bioImages: [],
        bioPreviewUrls: [],
        slots: [],
        bookings: [],
        myBookings: [],
        selectedId: null,
        canManage: false,
        isHost: false,
        isAdmin: false,
        userId: '',
        levelIndex: 0,
        levelLabels: ui.LEVELS.map(item => item.label),
        levelText: ui.LEVELS[0].label,
        contactName: '',
        contactPhone: '',
        note: '',
        submitting: false,
        gate: null,
        reportShow: false,
        reportMeta: { table: '', id: 0, name: '', owner: '' },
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

    // 点击教练简介图片打开全屏大图预览，支持左右切换。
    onPreviewBioImage(event) {
        ui.previewImages(this.data.bioPreviewUrls, Number(event.currentTarget.dataset.index) || 0);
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
            this.setData({ loading: false, gate: access.gate, list: [], coach: null, bioImages: [], bioPreviewUrls: [], slots: [], bookings: [], myBookings: [] });
            return;
        }
        this.setData({ gate: null });
        const __swc3 = await Promise.all([
            api.get('coaches', id),
            api.list('coach_slots', { filters: [{ column: 'coach_id', value: id }], order: 'date', ascending: true, limit: 100 }),
            api.list('coach_bookings', { filters: [{ column: 'coach_id', value: id }], order: 'created_at', ascending: true, limit: 100 }),
        ]);
        const coachResult = __swc3[0], slotResult = __swc3[1], bookingResult = __swc3[2];
        if (coachResult.error || !coachResult.data) {
            this.setData({ loading: false, error: coachResult.error ? coachResult.error.message : '教练资料已不存在' });
            return;
        }
        const raw = coachResult.data;
        const avatarInfo = await avatarUtil.resolve(raw.avatar, raw.name);
        const userId = access.session ? access.session.user.id : '';
        const isHost = !!userId && raw.owner_id === userId;
        // 可约时段无需审核，只要处于开放状态即可对外展示。
        const slots = (slotResult.error ? [] : slotResult.data)
            .filter(row => row.status === 'open')
            .map(row => Object.assign({}, row, {
                resortText: row.resort || raw.resort || '雪场待定',
                capacityText: Number(row.capacity) > 0 ? `${row.capacity} 人` : '不限',
            }));
        const bookings = (bookingResult.error ? [] : bookingResult.data).map(decorateBooking);
        const bioPaths = ui.parseImages(raw.bio_images);
        const bioSigned = await api.signedUrlsWithThumb(bioPaths);
        const bioImages = bioSigned.map(s => s.thumb || s.hd || s.url).filter(Boolean);
        const bioPreviewUrls = bioSigned.map(s => s.hd || s.url).filter(Boolean);
        const patch = {
            loading: false,
            bioImages,
            bioPreviewUrls,
            coach: Object.assign({}, raw, {
                avatarUrl: avatarInfo.photoUrl,
                avatarClass: avatarInfo.className,
                frameClass: avatarUtil.frameClass(raw.activeFrame),
                initial: avatarInfo.glyph,
                titleText: raw.title || '滑雪教练',
                certificatesText: raw.certificates || '未填写',
                specialtiesText: raw.specialties || '双板 / 单板教学',
                priceText: ui.money(raw.price_per_hour),
                resortText: raw.resort || '雪场待定',
                yearsText: `${raw.years || 0} 年教龄`,
                contactText: raw.contact || '预约后联系',
                bioText: raw.bio || '教练还没有填写简介',
            }),
            slots,
            bookings,
            myBookings: bookings.filter(row => row.owner_id === userId),
            selectedId: slots.length > 0 ? slots[0].id : null,
            userId,
            isAdmin: access.isAdmin,
            isHost,
            // 教练资料仅认证教练本人或管理员可继续编辑。
            canManage: access.isAdmin || (isHost && access.canCoach),
            reportMeta: { table: 'coaches', id: id, name: raw.name || raw.title || '这位教练', owner: raw.owner_id || '' },
        };
        if (access.member) {
            patch.contactName = this.data.contactName || access.member.display_name || '';
            patch.contactPhone = this.data.contactPhone || access.member.phone || '';
        }
        this.setData(patch);
    },

    onSelectSlot(event) {
        this.setData({ selectedId: Number(event.currentTarget.dataset.id) });
    },
    onLevelChange(event) {
        const index = Number(event.detail.value);
        this.setData({ levelIndex: index, levelText: ui.LEVELS[index].label });
    },
    onContactNameInput(event) { this.setData({ contactName: event.detail.value }); },
    onContactPhoneInput(event) { this.setData({ contactPhone: event.detail.value }); },
    onNoteInput(event) { this.setData({ note: event.detail.value }); },

    async onSubmit() {
        if (!(await guard.requireAction())) return;
        const slot = this.data.slots.find(row => row.id === this.data.selectedId);
        if (!slot) {
            ui.toast('请先选择可约时段');
            return;
        }
        if (!this.data.contactName.trim() || !this.data.contactPhone.trim()) {
            ui.toast('请填写姓名和联系电话');
            return;
        }
        this.setData({ submitting: true });
        const result = await api.create('coach_bookings', {
            coach_id: this.data.id,
            slot_id: slot.id,
            slot_text: `${slot.date} ${slot.start_time}-${slot.end_time}`,
            contact_name: this.data.contactName.trim(),
            contact_phone: this.data.contactPhone.trim(),
            level: ui.LEVELS[this.data.levelIndex].value,
            note: this.data.note.trim(),
            status: 'booked',
        });
        this.setData({ submitting: false });
        if (result.error) {
            const text = String(result.error.message || '');
            ui.toast(text.indexOf('duplicate') >= 0 || text.indexOf('23505') >= 0 ? '你已经预约过这个时段' : result.error.message);
            return;
        }
        ui.success('预约成功');
        this.setData({ note: '' });
        this.load();
    },

    async onCancelBooking(event) {
        const id = Number(event.currentTarget.dataset.id);
        const agreed = await ui.confirm('确定取消这次预约吗？', '取消预约');
        if (!agreed) return;
        const result = await api.remove('coach_bookings', id);
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已取消预约');
        this.load();
    },

    async onRefresh() {
        await this.load();
        if (this.data.gate) ui.toast('仍在审核中，请稍后再试');
        else ui.success('审核已通过，已解锁全部功能');
    },

    onManage() {
        wx.navigateTo({ url: `/pages/coach-edit/coach-edit?id=${this.data.id}` });
    },
});
