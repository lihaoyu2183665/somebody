const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const avatarUtil = require('../../utils/avatar');

const EMPTY_STATS = { posts: 0, signups: 0, roster: 0, orders: 0, bookings: 0 };

const STATE_TEXT = {
    guest: { text: '未注册', desc: '登录后创建会员档案，填写完整基本信息并提交审核，管理员通过后即可成为正式会员。', tone: 'chip-warn' },
    draft: { text: '资料待完善', desc: '注册已成功，申请尚未提交。点击上方头像进入基本信息页，填完清单里的每一项并点「提交审核」；管理员只会看到已提交的申请。', tone: 'chip-warn' },
    pending: { text: '待审核会员', desc: '注册申请已提交，等待管理员审核。审核期间可撤回申请修改资料；审核通过前无法查看各分项目内容、发布信息或报名。', tone: 'chip-warn' },
    rejected: { text: '审核未通过', desc: '请按管理员意见点击头像进入基本信息页完善资料，并重新提交审核。', tone: 'chip-warn' },
    cancelled: { text: '账号已被移除', desc: '俱乐部管理员已删除此账号的会员档案，全部会员功能已停用。请用微信重新登录，重新填写基本信息并提交审核，管理员通过后即可再次使用。', tone: 'chip-warn' },
    active: { text: '正式会员', desc: '已解锁全部功能。你发布的信息仍需管理员审核通过后才会对外展示；教练主页与排课需管理员授予教练权限。', tone: 'chip-ok' },
    admin: { text: '俱乐部管理员', desc: '拥有全部功能权限，可在审核中心查看全部注册信息、审批会员与发布内容，发布的内容无需审核直接展示，并提升或撤销其他管理员。', tone: 'chip-ok' },
};

Page({
    data: {
        loading: true,
        signedIn: false,
        canView: false,
        memberState: 'guest',
        isAdmin: false,
        isCoach: false,
        canCoach: false,
        displayName: '雪友',
        initial: '雪',
        roleText: '未注册',
        roleColor: ui.ROLE_COLORS.guest,
        avatarPhotoUrl: '',
        avatarClass: '',
        avatarGlyph: '雪',
        frameClass: 'frame-none',
        levelText: '未填写水平',
        statusText: '未注册',
        statusDesc: '',
        statusTone: 'chip-warn',
        stats: EMPTY_STATS,
        contactVisible: false,
        contactList: [],
    },

    onShow() {
        this.load();
    },

    async load() {
        this.setData({ loading: true });
        try {
            const access = await guard.access();
            const state = access.state;
            const stateInfo = STATE_TEXT[state] || STATE_TEXT.draft;
            if (state === 'guest') {
                this.setData({
                    loading: false,
                    signedIn: false,
                    canView: false,
                    memberState: state,
                    isAdmin: false,
                    isCoach: false,
                    canCoach: false,
                    displayName: '雪友',
                    initial: '雪',
                    roleText: '未注册',
                    roleColor: ui.ROLE_COLORS.guest,
                    avatarPhotoUrl: '',
                    avatarClass: '',
                    avatarGlyph: '雪',
                    levelText: '未填写水平',
                    statusText: stateInfo.text,
                    statusDesc: stateInfo.desc,
                    statusTone: stateInfo.tone,
                    stats: EMPTY_STATS,
                });
                return;
            }

            const member = access.member;
            const session = access.session || {};
            const uid = session.user && session.user.id;
            const ownerFilter = [{ column: 'owner_id', value: uid }];
            let stats = EMPTY_STATS;
            if (access.canView) {
                // 用索引取值而非数组解构，避免 SWC 注入 _sliced_to_array/_array_with_holes
                // 辅助模块（开发者工具 3.18.2 增量编译时该模块表丢失会导致 mine 页报错）。
                const results = await Promise.all([
                    api.list('carpool_posts', { filters: ownerFilter, limit: 100 }),
                    api.list('trip_activities', { filters: ownerFilter, limit: 100 }),
                    api.list('gear_items', { filters: ownerFilter, limit: 100 }),
                    api.list('coaches', { filters: ownerFilter, limit: 100 }),
                    api.list('carpool_signups', { filters: ownerFilter, limit: 100 }),
                    api.list('trip_orders', { filters: ownerFilter, limit: 100 }),
                    api.list('coach_bookings', { filters: ownerFilter, limit: 100 }),
                ]);
                const count = result => (result.error ? 0 : result.data.length);
                stats = {
                    posts: count(results[0]) + count(results[1]) + count(results[2]) + count(results[3]),
                    signups: count(results[4]),
                    // 参与记录与订单管理均展示自己全部订单，口径一致。
                    roster: count(results[5]),
                    orders: count(results[5]),
                    bookings: count(results[6]),
                };
            }
            const name = (member && member.display_name) || (session.user && session.user.name) || '雪友';
            const avatarInfo = await avatarUtil.resolve(member && member.avatar, name);
            this.setData({
                loading: false,
                signedIn: true,
                canView: access.canView,
                memberState: state,
                isAdmin: access.isAdmin,
                isCoach: access.isCoach,
                canCoach: access.canCoach,
                displayName: name,
                initial: ui.initial(name),
                isSuperAdmin: access.isSuperAdmin,
                roleText: access.isSuperAdmin ? '高级管理员' : (access.isAdmin ? '俱乐部管理员' : (access.isCoach ? '认证教练' : stateInfo.text)),
                roleColor: ui.roleColor(member && member.role, member && member.status),
                avatarPhotoUrl: avatarInfo.photoUrl,
                avatarClass: avatarInfo.className,
                avatarGlyph: avatarInfo.glyph,
                frameClass: avatarUtil.frameClass(member && member.active_frame),
                levelText: member ? ui.levelLabel(member.snow_level) : '未填写水平',
                statusText: access.isSuperAdmin ? '高级管理员' : stateInfo.text,
                statusDesc: access.isSuperAdmin
                    ? '俱乐部最高权限，拥有全部管理与审批能力；高级管理员仅有一名，其档案不对其他用户可见。'
                    : (access.isCoach
                        ? '已获认证教练权限：可发布与管理教练主页、安排可约时段并查看学员预约；教练资料与时段仍需管理员审核通过后展示。'
                        : stateInfo.desc),
                statusTone: stateInfo.tone,
                stats,
            });
        } catch (e) {
            // 兜底：任何异常（网络/解析/字段缺失）都不能让页面永久卡在加载态。
            console.error('[mine] 加载会员信息失败', e);
            this.setData({ loading: false });
            ui.toast('会员信息加载失败，请稍后下拉重试');
        }
    },

    onLogin() {
        wx.navigateTo({ url: '/pages/login/login' });
    },

    async onRefreshStatus() {
        await this.load();
        const state = this.data.memberState;
        ui.toast(this.data.canView
            ? '审核已通过，功能已解锁'
            : (state === 'cancelled'
                ? '该账号已被管理员移除，请重新登录注册'
                : (state === 'draft' ? '请先完善基本信息并提交审核' : (state === 'rejected' ? '请修改资料后重新提交审核' : '仍在审核中，请稍后再试'))));
    },

    async requireLogin(action) {
        const allowed = await guard.requireAction();
        if (allowed) action();
    },

    // 点头像：已上传照片时查看头像大图；未上传照片（卡通/首字）时仍进入个人资料编辑。
    onMineAvatarTap() {
        if (this.data.avatarPhotoUrl) {
            this.onPreviewAvatar({ currentTarget: { dataset: { url: this.data.avatarPhotoUrl } } });
            return;
        }
        this.onEditMember();
    },

    onEditMember() {
        wx.navigateTo({ url: '/pages/member-edit/member-edit' });
    },

    // 统计格快捷入口：点「我的发布」等可直接查看对应记录分类。
    onStat(event) {
        const tab = event.currentTarget.dataset.tab;
        this.requireLogin(() => wx.navigateTo({ url: `/pages/my-records/my-records?tab=${tab}` }));
    },

    // 雪场图为公开资料，无需登录即可查看。
    onSkiMaps() {
        wx.navigateTo({ url: '/pages/ski-maps/ski-maps' });
    },

    onRecords() {
        this.requireLogin(() => wx.navigateTo({ url: '/pages/my-records/my-records?tab=posts' }));
    },

    onMembers() {
        this.requireLogin(() => wx.navigateTo({ url: '/pages/members/members' }));
    },

    onCoach() {
        if (!this.data.canCoach) {
            wx.showModal({
                title: '申请成为认证教练',
                content: '教练主页与可约时段仅由俱乐部认证教练发布。请联系管理员在「审核中心 → 会员注册」把你的账号提升为教练权限，提权后立即生效。',
                showCancel: false,
                confirmText: '知道了',
                confirmColor: '#3D78A8',
            });
            return;
        }
        this.requireLogin(() => wx.navigateTo({ url: '/pages/coach-edit/coach-edit' }));
    },

    onAdmin() {
        this.requireLogin(() => wx.navigateTo({ url: '/pages/admin/admin' }));
    },

    async onLogout() {
        const agreed = await ui.confirm('退出后需要重新登录才能发布与报名。', '退出登录');
        if (!agreed) return;
        const result = await api.signOut();
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已退出');
        this.load();
    },

    // 联系我们：底部品牌区入口，点击展示俱乐部联系人微信，游客也可用。
    // 头像 / 昵称 / 头像框每次打开都从后端实时读取，跟随会员个人资料变动。
    async onOpenContact() {
        this.setData({ contactVisible: true });
        const result = await api.contacts();
        if (result.error || !result.data || !result.data.length) return;
        const items = result.data;
        const infos = await Promise.all(items.map(item => avatarUtil.resolve(item.avatar, item.displayName || item.name)));
        const list = items.map((item, index) => {
            const info = infos[index];
            return {
                name: item.name,
                wechat: item.wechat,
                photoUrl: info.photoUrl,
                avatarClass: info.className,
                glyph: info.glyph,
                frameClass: avatarUtil.frameClass(item.activeFrame),
            };
        });
        this.setData({ contactList: list });
    },

    onCloseContact() {
        this.setData({ contactVisible: false });
    },
});
