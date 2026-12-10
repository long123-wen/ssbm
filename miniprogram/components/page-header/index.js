Component({
  properties: {
    title: { type: String, value: '' },
    subtitle: { type: String, value: '' },
    competitionName: { type: String, value: '' },
    teamName: { type: String, value: '' },
    teams: { type: Array, value: [] },
    teamIndex: { type: Number, value: 0 },
    showProfile: { type: Boolean, value: true },
  },
  methods: {
    onSwitchCompetition: function () { this.triggerEvent('switchcompetition'); },
    onTeamChange: function (e) { this.triggerEvent('switchteam', { value: Number(e.detail.value) }); },
    onToggleTheme: function () { this.triggerEvent('toggletheme'); },
    onProfile: function () { this.triggerEvent('profile'); },
  },
});
