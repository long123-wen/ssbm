Component({
  properties: {
    visible: { type: Boolean, value: false },
    title: { type: String, value: '' },
  },
  methods: {
    onTap: function () { this.triggerEvent('tap'); },
  },
});
