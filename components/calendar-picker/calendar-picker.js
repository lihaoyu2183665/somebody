const ui = require('../../utils/ui');

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

// 日历式日期选择器：按月展示网格，可翻月、选日、回到今天。
// 页面传入 show / value（YYYY-MM-DD），选日抛 change 事件（detail.value），关闭抛 close。
Component({
    properties: {
        show: { type: Boolean, value: false },
        value: { type: String, value: '' },
    },

    data: {
        weekdays: WEEKDAYS,
        year: 0,
        month: 0,
        label: '',
        cells: [],
    },

    observers: {
        'show, value': function (show, value) {
            if (show) this.build(value);
        },
    },

    methods: {
        build(value) {
            const selected = value || ui.today();
            const parts = selected.split('-');
            let year = Number(parts[0]);
            let month = Number(parts[1]);
            if (!year || !month) {
                const now = new Date();
                year = now.getFullYear();
                month = now.getMonth() + 1;
            }
            const grid = ui.calendarMonth(year, month, selected);
            this.setData({ year: grid.year, month: grid.month, label: grid.label, cells: grid.cells });
        },

        onShift(event) {
            const delta = Number(event.currentTarget.dataset.delta);
            let year = this.data.year;
            let month = this.data.month + delta;
            if (month < 1) { month = 12; year -= 1; }
            if (month > 12) { month = 1; year += 1; }
            const grid = ui.calendarMonth(year, month, this.properties.value);
            this.setData({ year: grid.year, month: grid.month, label: grid.label, cells: grid.cells });
        },

        onPick(event) {
            const key = event.currentTarget.dataset.key;
            if (!key) return;
            this.triggerEvent('change', { value: key });
        },

        onToday() {
            const value = ui.today();
            this.build(value);
            this.triggerEvent('change', { value });
        },

        onClose() {
            this.triggerEvent('close');
        },

        noop() {},
    },
});
