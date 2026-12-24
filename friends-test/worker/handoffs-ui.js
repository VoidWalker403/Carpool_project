const parcelActions = [
  'parcelSend',
  'parcelAccept',
  'parcelVerify',
  'parcelReset',
  'parcelCancel',
  'parcelReturn',
];
const groupActions = [
  'parcels',
  'newParcel',
  'trusted',
  'callHelp',
  'sendAlert',
  'safeAgain',
  ...parcelActions,
];
function parcelList() {
  modal(
    'Group parcels',
    `<div class="stack" id="packages">
 <p class="sub">Practice a handoff on an upcoming checked ride. One item per car. No delivery fees, insurance or commercial dispatch. Use fictional details only.</p>
 ${btn('newParcel', 'Add a parcel', 'ink full')}
 ${
   state.parcels
     .map((item) => {
       const r = state.rides.find((t) => t.id === item.ride);
       if (!r) return '';
       const driver = item.driver === state.me,
         collect = item.phase === 'Ready for pickup',
         transit = item.phase === 'In transit',
         returning = item.phase === 'Returning';
       const holder = (transit ? item.recipient : item.sender) === state.me;
       return `<div class="review stack"><div class="between"><b>${item.category} · ${item.grams / 1000} kg</b><span class="pill dim">${item.phase}</span></div>
 <h3>${route(r)}</h3><p>${stamp(r.departure)} · ₹${item.value} declared</p>
 <p>From ${safe(person(item.sender))} to ${safe(person(item.recipient))} · Driver ${safe(person(item.driver))}</p>
 ${driver && item.phase === 'Requested' ? `<form id="parcelAccept-${item.id}">${hidden('parcel', item.id)}${hidden('ride', r.id)}${checkField('confirm', 'I checked the contents, safe capacity and recipient.')}<button class="btn">Accept parcel</button></form>` : ''}
 ${item.token && holder ? `<b>${collect ? 'Pickup' : returning ? 'Return' : 'Delivery'} code</b><strong class="digits">${item.locked ? 'Locked' : item.code}</strong><small>Only share in person at this handoff.</small>${btn('parcelReset', 'Replace code', 'text', item.id)}` : ''}
 ${
   item.token && driver
     ? `<form id="parcelVerify-${item.id}">${hidden('parcel', item.id)}${hidden('token', item.token)}
 <label>${collect ? 'Pickup' : returning ? 'Return' : 'Delivery'} code<input required name="code" autocomplete="off" inputmode="numeric" maxlength="6" pattern="[0-9]{6}"></label>
 <button class="btn">Verify handoff</button></form>`
     : ''
 }
 ${collect || item.phase === 'Requested' ? btn('parcelCancel', 'Cancel parcel', 'text', item.id) : transit ? btn('parcelReturn', 'Arrange return to sender', 'alt', item.id) : ''}
 ${item.finished ? `<small>Confirmed by code · ${stamp(item.finished)}</small>` : ''}</div>`;
     })
     .join('') || '<p>You have no parcels in this group.</p>'
 }
 <p class="sub">Reopen to refresh. For a lost item, use a private trip report.</p></div>`,
  );
}
function parcelForm() {
  const available = state.rides.filter(
    (r) => !r.sample && r.driver !== state.me && r.valid && r.status === 'open' && r.departure > now(),
  );
  if (!available.length || state.people.length < 3)
    return notify('You need three group members and a future checked ride offered by another person.');
  modal(
    'Add a parcel',
    `<form id="parcelSend-new">${hidden('parcel', RideRules.id())}
 <label>Checked ride<select name="ride">${available.map((r) => `<option value="${r.id}">${safe(r.from)} → ${safe(r.to)} · ${stamp(r.departure)} · ${safe(person(r.driver))}</option>`).join('')}</select></label>
 <label>Recipient (choose someone other than the driver)<select name="recipient" required><option value="">Select member</option>${state.people
   .filter((p) => p.id !== state.me)
   .map((p) => `<option value="${p.id}">${safe(p.name)}</option>`)
   .join('')}</select></label>
 <label>Item<select name="category">${selection(['Books', 'Clothing', 'Stationery'])}</select></label>
 <div class="cols"><label>Weight · kg<input name="kg" type="number" min="0.001" max="100" step="0.001" required></label><label>Value · ₹<input type="number" name="value" min="0" max="10000" required></label></div>
 ${checkField('safe', 'No prohibited, dangerous or restricted items. I will show contents and confirm the handoff in person.')}
 <p class="sub">Only you, the selected recipient and the driver see these details. Collection requires a passenger booking and separate pickup and delivery codes.</p><button class="btn">Request handoff</button></form>`,
  );
}
function alertPanel() {
  const chosen = state.trusted || [];
  modal(
    'Trusted people',
    `<form id="contacts"><p>Choose up to five friends in this group. They can see your help alert while the group is open in their browser. No automatic emergency call, push alert or location is sent.</p>
 ${state.people
   .filter((m) => m.id !== state.me)
   .map(
     (m) =>
       `<label class="check"><input type="checkbox" name="members" value="${m.id}" ${chosen.includes(m.id) ? 'checked' : ''}><span>${safe(m.name)}</span></label>`,
   )
   .join('')}
 <button class="btn">Save trusted people</button></form>`,
  );
}
function alertsPanel() {
  return (state.alerts ?? [])
    .filter((a) => a.at > now() - 3600000)
    .map((a) => {
      const r = state.rides.find((x) => x.id === a.ride);
      return `<div class="emergency"><div><b>${a.by === state.me ? 'You asked for help' : safe(person(a.by)) + ' needs help'}</b><p>${safe(r?.from)} → ${safe(r?.to)} · ${time(a.at)}</p><p>Contact each other directly. Call emergency services if necessary.</p>
 <div class="actions"><a href="tel:112" class="btn red small">Call 112</a>${a.by === state.me ? btn('safeAgain', 'End alert', 'small alt', a.id) : ''}</div></div></div>`;
    })
    .join('');
}
function handoffClick(act, key, el) {
  if (act === 'parcels') return parcelList();
  if (act === 'newParcel') return parcelForm();
  if (act === 'trusted') return alertPanel();
  if (act === 'safeAgain') return change(act, { alert: key }, el);
  if (act === 'callHelp') {
    const names = state.trusted.map((t) => safe(person(t))).join(', ');
    return modal(
      'Ask friends for help',
      `<div class="stack">${emergency}
   ${names ? `<p>Your name, trip and alert time will appear for ${names} on their group screen for up to one hour. They may be offline. This does not contact emergency services or share GPS.</p>${btn('sendAlert', 'Show help alert to friends', 'red full', key)}` : '<p>Add trusted people in this group first.</p>'}
   ${btn('trusted', 'Choose trusted people', 'alt')}</div>`,
    );
  }
  if (act === 'sendAlert') return change('helpAlert', { ride: key, confirm: true }, el);
  const item = state.parcels.find((p) => p.id === key);
  if (item) return change(act, { parcel: key, token: item.token, ride: item.ride }, el);
}
function handoffSubmit(form, fields, button) {
  const act = form.id.split('-')[0];
  if (act === 'contacts') return change(act, { members: new FormData(form).getAll('members') }, button);
  fields.grams = Math.round(Number(fields.kg) * 1000);
  fields.value = Number(fields.value);
  fields.safe = fields.safe === 'on';
  fields.confirm = fields.confirm === 'on';
  return change(act, fields, button);
}
