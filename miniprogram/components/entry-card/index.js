Component({
  properties: {
    title: { type: String, value: '' },
    meta: { type: String, value: '' },
    // WXML 不能调用 join，由 observer 预计算展示文案
    names: {
      type: Array,
      value: [],
      observer: function (list) {
        const arr = list || [];
        this.setData({
          namesText: arr.length >= 3 ? (arr[0] + '等') : arr.join('、'),
        });
      },
    },
    selected: { type: Boolean, value: false },
    badgeText: { type: String, value: '' },
    badgeClass: { type: String, value: '' },
    showCheckbox: { type: Boolean, value: false },
  },
  data: {
    namesText: '',
  },
  methods: {
    onTap: function () { this.triggerEvent('select'); },
  },
});
