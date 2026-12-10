Component({
  properties: {
    title: { type: String, value: '' },
    meta: { type: String, value: '' },
    names: { type: Array, value: [] },
    selected: { type: Boolean, value: false },
    badgeText: { type: String, value: '' },
    badgeClass: { type: String, value: '' },
    showCheckbox: { type: Boolean, value: false },
  },
  methods: {
    onTap: function () { this.triggerEvent('select'); },
  },
});
