Component({
  properties: {
    title: { type: String, value: '' },
    subtitle: { type: String, value: '' },
    icon: { type: String, value: '' },
    /** 页头图标图片路径（优先于 icon 文本） */
    iconSrc: { type: String, value: '' },
  },
});
