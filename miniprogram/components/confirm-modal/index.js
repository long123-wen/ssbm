Component({
  properties: {
    open: { type: Boolean, value: false },
    title: { type: String, value: '确认操作' },
    content: { type: String, value: '' },
    confirmText: { type: String, value: '确定' },
    cancelText: { type: String, value: '取消' },
    danger: { type: Boolean, value: false },
  },
  methods: {
    onConfirm: function () { this.triggerEvent('confirm'); },
    onCancel: function () { this.triggerEvent('cancel'); },
    onMask: function () { this.triggerEvent('cancel'); },
    noop: function () {},
  },
});
