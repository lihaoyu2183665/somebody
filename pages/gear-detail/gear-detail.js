const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const profile = require('../../utils/profile');
const avatarUtil = require('../../utils/avatar');

function timeText(value) {
    if (!value) return '';
    const date = new Date(value);
    if (isNaN(date.getTime())) return '';
    const pad = number => (number < 10 ? `0${number}` : `${number}`);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

Page({
    data: {
        id: null,
        loading: true,
        error: '',
        gear: null,
        images: [],
        previewUrls: [],
        paths: [],
        canManage: false,
        isAdmin: false,
        gate: null,
        ownerVisible: false,
        ownerDetail: null,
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

    // 点击装备图片打开全屏大图预览：支持双指缩放、左右滑动切换与长按保存。
    onPreviewImage(event) {
        const urls = this.data.previewUrls.length ? this.data.previewUrls : this.data.images;
        if (!urls.length) return;
        const index = Number(event.currentTarget.dataset.index) || 0;
        ui.previewImages(urls, index);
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
            this.setData({ loading: false, gate: access.gate, list: [], gear: null, images: [], previewUrls: [], paths: [] });
            return;
        }
        this.setData({ gate: null });
        const result = await api.get('gear_items', id);
        if (result.error || !result.data) {
            this.setData({ loading: false, error: result.error ? result.error.message : '装备已不存在' });
            return;
        }
        const raw = result.data;
        const paths = ui.parseImages(raw.images);
        // 三档图片：轮播用缩略图，点开用 1920px 高清预览图，档位缺失时回退原图。
        const signed = await api.signedUrlsWithThumb(paths);
        const images = signed.map(s => s.thumb || s.hd || s.url).filter(Boolean);
        const previewUrls = signed.map(s => s.hd || s.url).filter(Boolean);
        const userId = access.session ? access.session.user.id : '';
        const role = access.member ? access.member.role : 'member';
        const isAdmin = !!access.isAdmin;
        // 发布者头像与昵称实时取会员档案（后端按 owner_id 投影附带），不落库到装备表。
        const ownerName = raw.ownerDisplayName || raw.owner_name || '雪友';
        const ownerAvatar = await avatarUtil.resolve(raw.ownerAvatar, ownerName);
        this.setData({
            loading: false,
            paths,
            images,
            previewUrls,
            gear: Object.assign({}, raw, {
                conditionText: raw.condition_type === 'new' ? '全新' : '二手闲置',
                statusText: ui.statusLabel(raw.status),
                isOnSale: raw.status === 'on_sale',
                priceText: ui.money(raw.price),
                originalText: raw.original_price ? ui.money(raw.original_price) : '',
                tradePlaceText: raw.trade_place || '面交，具体商量',
                contactText: raw.contact || '发布者未填写',
                ownerText: ownerName,
                ownerPhotoUrl: ownerAvatar.photoUrl,
                ownerAvatarClass: ownerAvatar.className,
                ownerGlyph: ownerAvatar.glyph,
                ownerFrameClass: avatarUtil.frameClass(raw.ownerFrame),
                descriptionText: raw.description || '发布者未填写描述',
            }),
            isAdmin: isAdmin,
            canManage: (!!userId && raw.owner_id === userId) || isAdmin,
            ownerVisible: false,
            ownerDetail: null,
            reportMeta: { table: 'gear_items', id: id, name: raw.title || '这件雪具', owner: raw.owner_id || '' },
        });
    },

    // 仅管理员可点击发布者查看完整会员资料；普通会员点击无任何动作。
    // 装备发布者头像：管理员点开头像仍查看完整会员资料，普通会员点开大图。
    onOwnerAvatarTap(event) {
        if (this.data.isAdmin) {
            this.onOpenOwner();
            return;
        }
        this.onPreviewAvatar(event);
    },

    async onOpenOwner() {
        if (!this.data.isAdmin || !this.data.gear) return;
        const ownerId = this.data.gear.owner_id;
        if (!ownerId) return;
        this.setData({ ownerVisible: true, ownerDetail: null });
        const result = await api.list('members', {
            filters: [{ column: 'owner_id', method: 'eq', value: ownerId }],
            limit: 1,
        });
        if (result.error || !result.data || !result.data.length) {
            this.setData({ ownerDetail: { missing: true } });
            return;
        }
        const member = result.data[0];
        const name = member.display_name || member.owner_name || this.data.gear.ownerText || '雪友';
        const avatar = await avatarUtil.resolve(member.avatar, name);
        this.setData({
            ownerDetail: {
                name: name,
                avatarPhotoUrl: avatar.photoUrl,
                avatarClass: avatar.className,
                glyph: avatar.glyph,
                frameClass: avatarUtil.frameClass(member.active_frame),
                wxName: member.owner_name || '未填写',
                realName: member.real_name || '未填写',
                idCard: profile.normalizeIdCard(member.id_card_no) || '未填写',
                gender: profile.genderLabel(member.gender),
                phone: member.phone || '未填写',
                level: ui.levelLabel(member.snow_level),
                role: ui.roleLabel(member.role),
                status: ui.memberStatusLabel(member.status),
                registeredAt: timeText(member.created_at) || '未记录',
                reviewNote: member.review_note || '无',
            },
        });
    },

    onCloseOwner() {
        this.setData({ ownerVisible: false });
    },

    async onCopyContact() {
        if (!(await guard.requireAction())) return;
        const text = this.data.gear.contact || '';
        if (!text) {
            ui.toast('发布者未填写联系方式');
            return;
        }
        wx.setClipboardData({
            data: text,
            success: () => ui.success('联系方式已复制'),
        });
    },

    async onRefresh() {
        await this.load();
        if (this.data.gate) ui.toast('仍在审核中，请稍后再试');
        else ui.success('审核已通过，已解锁全部功能');
    },

    onEdit() {
        wx.navigateTo({ url: `/pages/gear-edit/gear-edit?id=${this.data.id}` });
    },

    async onToggleSold() {
        const next = this.data.gear.isOnSale ? 'sold' : 'on_sale';
        const result = await api.update('gear_items', this.data.id, { status: next });
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success(next === 'sold' ? '已标记售出' : '已重新上架');
        this.load();
    },

    async onDelete() {
        const agreed = await ui.confirm('删除后不可恢复，云端图片也会一并清除。', '删除装备');
        if (!agreed) return;
        const result = await api.remove('gear_items', this.data.id);
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        for (const path of this.data.paths) {
            await api.removeImage(path);
        }
        ui.success('已删除');
        setTimeout(() => wx.navigateBack(), 700);
    },
});
