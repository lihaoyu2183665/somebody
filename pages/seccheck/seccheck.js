// 内容安全自检举证页（管理员可见）：一屏展示 msgSecCheck / imgSecCheck / mediaCheckAsync 真实返回。
const api = require('../../utils/api');
const ui = require('../../utils/ui');

function codeText(item) {
    if (!item) return '—';
    if (typeof item.errcode === 'number') return 'errcode: ' + item.errcode;
    return item.checked ? '已检测' : '跳过';
}

Page({
    data: {
        loading: false,
        ran: false,
        result: null,
        textCode: '',
        imageCode: '',
        mediaCode: '',
        ready: false,
    },

    onLoad() {
        this.run();
    },

    async run() {
        this.setData({ loading: true, ran: false });
        try {
            const result = await api.seccheckSelfTest();
            if (result.error) {
                ui.toast(result.error.message || '自检失败');
                this.setData({ loading: false });
                return;
            }
            const r = result.data || {};
            this.setData({
                loading: false,
                ran: true,
                result: r,
                textCode: codeText(r.text),
                imageCode: codeText(r.image),
                mediaCode: codeText(r.media),
                ready: !!r.ready,
            });
        } catch (e) {
            ui.toast('自检异常：' + (e.message || '未知错误'));
            this.setData({ loading: false });
        }
    },

    onCopy() {
        if (!this.data.result) return;
        const text = JSON.stringify(this.data.result, null, 2);
        wx.setClipboardData({
            data: text,
            success: () => ui.toast('检测结果已复制'),
        });
    },
});
