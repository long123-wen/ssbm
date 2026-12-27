Component({
  properties: {
    icon: { type: String, value: '' },
    /** 图标图片路径（优先于 icon 文本） */
    iconSrc: { type: String, value: '' },
    title: { type: String, value: '暂无数据' },
    desc: { type: String, value: '' },
    actionText: { type: String, value: '' },
  },
  methods: {
    onAction: function () { this.triggerEvent('action'); },
  },
});
