const api = require('../../utils/api');
const ui = require('../../utils/ui');

// 违规举报弹窗：选择原因 + 填写说明，提交到后端内容安全检测。
// 页面传入 targetTable / targetId / targetName / targetOwner，提交后抛 submitted 事件。
const REASONS = [
    { value: 'spam', label: '垃圾广告 / 导流' },
    { value: 'fraud', label: '诈骗 / 虚假信息' },
    { value: 'porn', label: '色情低俗' },
    { value: 'abuse', label: '辱骂 / 人身攻击' },
    { value: 'fake', label: '冒充 / 侵权' },
    { value: 'other', label: '其他违规' },
];

Component({
    properties: {
        show: { type: Boolean, value: false },
        targetTable: { type: String, value: '' },
        targetId: { type: Number, value: 0 },
        targetName: { type: String, value: '' },
        targetOwner: { type: String, value: '' },
    },

    data: {
        reasons: REASONS,
        reason: 'spam',
        detail: '',
        submitting: false,
    },

    methods: {
        onClose() {
            if (this.data.submitting) return;
            this.triggerEvent('close');
        },

        onSelectReason(event) {
            this.setData({ reason: event.currentTarget.dataset.value });
        },

        onDetailInput(event) {
            this.setData({ detail: event.detail.value });
        },

        async onSubmit() {
            if (this.data.submitting) return;
            const { targetTable, targetId, targetOwner, reason, detail } = this.data;
            if (!targetTable || !targetId) return;
            this.setData({ submitting: true });
            const result = await api.submitReport({
                target_table: targetTable,
                target_id: targetId,
                target_owner: targetOwner,
                reason,
                detail,
            });
            this.setData({ submitting: false });
            if (result.error) {
                ui.toast(result.error.message);
                return;
            }
            this.setData({ detail: '' });
            this.triggerEvent('submitted', { report: result.data });
        },
    },
});
