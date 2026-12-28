const api = require('../../utils/api');
const ui = require('../../utils/ui');
const guard = require('../../utils/guard');
const avatarUtil = require('../../utils/avatar');
const image = require('../../utils/image');

let imageSeed = 0;

const STATUSES = [
    { value: 'active', label: '可预约' },
    { value: 'inactive', label: '暂停预约' },
];

// 可约人数：不限放首位，其次 1-10 人（不限存 0，与活动名额口径一致：capacity <= 0 视为不限）。
const CAPACITY_OPTIONS = [
    { value: 0, label: '不限' },
    { value: 1, label: '1 人' }, { value: 2, label: '2 人' }, { value: 3, label: '3 人' },
    { value: 4, label: '4 人' }, { value: 5, label: '5 人' }, { value: 6, label: '6 人' },
    { value: 7, label: '7 人' }, { value: 8, label: '8 人' }, { value: 9, label: '9 人' },
    { value: 10, label: '10 人' },
];

Page({
    data: {
        id: null,
        name: '',
        title: '',
        certificates: '',
        years: '',
        price: '',
        resort: '',
        specialties: '',
        bio: '',
        bioImages: [],
        removedBioPaths: [],
        compressing: false,
        contact: '',
        contactTypeIndex: 0,
        contactTypeLabels: ui.CONTACT_TYPES.map(item => item.label),
        contactTypeText: ui.CONTACT_TYPES[0].label,
        statusIndex: 0,
        statusLabels: STATUSES.map(item => item.label),
        statusText: STATUSES[0].label,
        slots: [],
        slotDate: ui.today(),
        slotEndDate: ui.today(),
        slotStart: '09:00',
        slotEnd: '11:00',
        slotResort: '',
        capacityLabels: CAPACITY_OPTIONS.map(item => item.label),
        capacityIndex: 0,
        calendarShow: false,
        calendarTarget: 'start',
        addingSlots: false,
        submitting: false,
        error: '',
        gate: null,
        avatarUrl: '',
        avatarClass: '',
        frameClass: 'frame-none',
        avatarInitial: '教',
    },

    onLoad(options) {
        this.init(options);
    },

    async init(options) {
        const state = await guard.requireCoachPage();
        if (!state.ok) {
            this.setData({ gate: state.gate });
            return;
        }
        this.setData({ gate: null });
        if (options.id) {
            this.setData({ id: Number(options.id) });
            this.load(Number(options.id));
            return;
        }
        const session = await api.getSession();
        if (!session) {
            ui.toast('请先登录');
            wx.navigateTo({ url: '/pages/login/login' });
            return;
        }
        const result = await api.list('coaches', {
            filters: [{ column: 'owner_id', value: session.user.id }],
            limit: 1,
        });
        const mine = !result.error && result.data && result.data[0];
        if (mine) {
            this.setData({ id: mine.id });
            this.load(mine.id);
        }
    },

    async load(id) {
        const __swc4 = await Promise.all([
            api.get('coaches', id),
            api.list('coach_slots', { filters: [{ column: 'coach_id', value: id }], order: 'date', ascending: true, limit: 100 }),
        ]);
        const coachResult = __swc4[0], slotResult = __swc4[1];
        const patch = {
            slots: (slotResult.error ? [] : slotResult.data).map(row => Object.assign({}, row, {
                resortText: row.resort || '雪场待定',
                capacityText: Number(row.capacity) > 0 ? `${row.capacity} 人` : '不限',
            })),
        };
        if (coachResult.data) {
            const row = coachResult.data;
            const avatarInfo = await avatarUtil.resolve(row.avatar, row.name);
            const statusIndex = Math.max(0, STATUSES.findIndex(item => item.value === row.status));
            const contact = ui.parseContact(row.contact);
            const contactTypeIndex = Math.max(0, ui.CONTACT_TYPES.findIndex(item => item.value === contact.type));
            const bioPaths = ui.parseImages(row.bio_images);
            const bioUrls = await api.signedUrls(bioPaths);
            Object.assign(patch, {
                bioImages: bioPaths.map((path, i) => {
                    imageSeed += 1;
                    return { key: `bi${imageSeed}`, path, tempPath: '', url: bioUrls[i] || '' };
                }),
                removedBioPaths: [],
                contact: contact.value,
                contactTypeIndex,
                contactTypeText: ui.CONTACT_TYPES[contactTypeIndex].label,
                avatarUrl: avatarInfo.photoUrl,
                avatarClass: avatarInfo.className,
                frameClass: avatarUtil.frameClass(row.activeFrame),
                avatarInitial: avatarInfo.glyph,
                name: row.name || '',
                title: row.title || '',
                certificates: row.certificates || '',
                years: String(row.years || 0),
                price: String(row.price_per_hour || 0),
                resort: row.resort || '',
                specialties: row.specialties || '',
                bio: row.bio || '',
                statusIndex,
                statusText: STATUSES[statusIndex].label,
            });
        }
        this.setData(patch);
    },

    onNameInput(event) { this.setData({ name: event.detail.value }); },
    onTitleInput(event) { this.setData({ title: event.detail.value }); },
    onCertificatesInput(event) { this.setData({ certificates: event.detail.value }); },
    onYearsInput(event) { this.setData({ years: event.detail.value }); },
    onPriceInput(event) { this.setData({ price: event.detail.value }); },
    onResortInput(event) { this.setData({ resort: event.detail.value }); },
    onSpecialtiesInput(event) { this.setData({ specialties: event.detail.value }); },
    onBioInput(event) { this.setData({ bio: event.detail.value }); },
    onPreviewBioImage(event) {
        const urls = (this.data.bioImages || []).map(item => item.url);
        ui.previewImages(urls, Number(event.currentTarget.dataset.index) || 0);
    },
    async onChooseBioImage() {
        const remain = 6 - this.data.bioImages.length;
        if (remain <= 0) {
            ui.toast('简介最多上传 6 张图片');
            return;
        }
        const temps = await image.chooseImages(remain);
        if (temps.length === 0) return;
        this.setData({ compressing: true });
        const compressed = await image.compressAll(temps);
        this.setData({ compressing: false });
        const added = compressed.map(tempPath => {
            imageSeed += 1;
            return { key: `bi${imageSeed}`, path: '', tempPath, url: tempPath };
        });
        this.setData({ bioImages: this.data.bioImages.concat(added) });
    },
    onRemoveBioImage(event) {
        const index = Number(event.currentTarget.dataset.index);
        const bioImages = this.data.bioImages.slice();
        const removed = bioImages.splice(index, 1)[0];
        const removedBioPaths = this.data.removedBioPaths.slice();
        if (removed && removed.path) removedBioPaths.push(removed.path);
        this.setData({ bioImages, removedBioPaths });
    },
    onContactTypeChange(event) {
        const index = Number(event.detail.value);
        this.setData({ contactTypeIndex: index, contactTypeText: ui.CONTACT_TYPES[index].label });
    },
    onContactInput(event) { this.setData({ contact: ui.stripChinese(event.detail.value) }); },
    onSlotResortInput(event) { this.setData({ slotResort: event.detail.value }); },
    onCapacityChange(event) { this.setData({ capacityIndex: Number(event.detail.value) }); },
    onOpenStartCalendar() { this.setData({ calendarTarget: 'start', calendarShow: true }); },
    onOpenEndCalendar() { this.setData({ calendarTarget: 'end', calendarShow: true }); },
    onCloseCalendar() { this.setData({ calendarShow: false }); },
    onCalendarChange(event) {
        const value = event.detail.value;
        const patch = { calendarShow: false };
        if (this.data.calendarTarget === 'end') {
            patch.slotEndDate = value;
            // 结束日期不能早于开始日期，自动跟进。
            if (value < this.data.slotDate) patch.slotDate = value;
        } else {
            patch.slotDate = value;
            if (value > this.data.slotEndDate) patch.slotEndDate = value;
        }
        this.setData(patch);
    },
    onSlotStart(event) { this.setData({ slotStart: event.detail.value }); },
    onSlotEnd(event) { this.setData({ slotEnd: event.detail.value }); },
    onStatusChange(event) {
        const index = Number(event.detail.value);
        this.setData({ statusIndex: index, statusText: STATUSES[index].label });
    },

    async onSubmit() {
        const data = this.data;
        if (!data.name.trim()) {
            this.setData({ error: '请填写教练姓名' });
            return;
        }
        if (data.price !== '' && (!Number.isFinite(Number(data.price)) || Number(data.price) < 0)) {
            this.setData({ error: '请填写正确的小时价' });
            return;
        }
        this.setData({ submitting: true, error: '' });
        const pending = (data.bioImages || []).filter(item => item.tempPath);
        let uploaded = [];
        if (pending.length > 0) {
            const uploadResult = await api.uploadImages(pending.map(item => item.tempPath));
            if (uploadResult.error) {
                this.setData({ submitting: false, error: uploadResult.error.message });
                return;
            }
            uploaded = uploadResult.data;
        }
        let cursor = 0;
        const bioPaths = (data.bioImages || []).map(item => {
            if (item.path) return item.path;
            const path = uploaded[cursor] || '';
            cursor += 1;
            return path;
        }).filter(Boolean);
        const payload = {
            name: data.name.trim(),
            title: data.title.trim(),
            certificates: data.certificates.trim(),
            years: Number(data.years) || 0,
            resort: data.resort.trim(),
            specialties: data.specialties.trim(),
            price_per_hour: Number(data.price) || 0,
            bio: data.bio.trim(),
            bio_images: ui.stringifyImages(bioPaths),
            contact: ui.formatContact(ui.CONTACT_TYPES[data.contactTypeIndex].value, data.contact),
            status: STATUSES[data.statusIndex].value,
        };
        const result = data.id
            ? await api.update('coaches', data.id, payload)
            : await api.create('coaches', payload);
        this.setData({ submitting: false });
        if (result.error) {
            this.setData({ error: result.error.message });
            return;
        }
        for (const path of data.removedBioPaths || []) {
            await api.removeImage(path);
        }
        ui.success(result.data && result.data.review_status === 'approved'
            ? '发布成功，已直接展示'
            : '已提交审核，通过后展示');
        this.setData({ id: result.data.id });
        this.load(result.data.id);
    },

    async onAddSlot() {
        const data = this.data;
        if (!data.id) {
            ui.toast('请先保存教练资料');
            return;
        }
        if (data.addingSlots) return;
        const dates = ui.dateRange(data.slotDate, data.slotEndDate, 31);
        if (!dates) {
            ui.toast('起止日期无效，或一次最多添加 31 天');
            return;
        }
        const capacity = CAPACITY_OPTIONS[data.capacityIndex].value;
        this.setData({ addingSlots: true });
        let created = 0;
        let firstError = '';
        for (const date of dates) {
            const result = await api.create('coach_slots', {
                coach_id: data.id,
                date,
                start_time: data.slotStart,
                end_time: data.slotEnd,
                resort: data.slotResort.trim() || data.resort.trim(),
                capacity,
                status: 'open',
            });
            if (result.error) {
                firstError = result.error.message;
                break;
            }
            created += 1;
        }
        this.setData({ addingSlots: false });
        if (firstError) {
            ui.toast(created ? `已添加 ${created} 天，随后失败：${firstError}` : firstError);
        } else {
            ui.success(dates.length > 1 ? `已添加 ${dates.length} 天时段` : '时段已添加');
        }
        this.load(data.id);
    },

    async onRemoveSlot(event) {
        const id = Number(event.currentTarget.dataset.id);
        const agreed = await ui.confirm('删除时段后，该时段下的预约也会取消。', '删除时段');
        if (!agreed) return;
        const result = await api.remove('coach_slots', id);
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        ui.success('已删除');
        this.load(this.data.id);
    },

    async onRefresh() {
        await this.init(this.data.id ? { id: this.data.id } : {});
        ui.toast(this.data.gate ? '教练权限尚未开通，请联系管理员提权' : '教练权限已生效');
    },

    async onDelete() {
        const agreed = await ui.confirm('删除后不可恢复，教练资料、时段与预约都会清除。', '删除教练资料');
        if (!agreed) return;
        const result = await api.remove('coaches', this.data.id);
        if (result.error) {
            ui.toast(result.error.message);
            return;
        }
        for (const item of this.data.bioImages || []) {
            if (item.path) await api.removeImage(item.path);
        }
        ui.success('已删除');
        setTimeout(() => wx.navigateBack(), 700);
    },
});
