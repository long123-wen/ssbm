Component({
  properties: {
    icon: { type: String, value: '空' },
    title: { type: String, value: '暂无数据' },
    desc: { type: String, value: '' },
    actionText: { type: String, value: '' },
  },
  methods: {
    onAction: function () { this.triggerEvent('action'); },
  },
});
