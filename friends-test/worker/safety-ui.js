// Private group checks, boarding and safety tools. The server applies all rules.
const checkField = (name, label) =>
  `<label class="check"><input required type="checkbox" name="${name}"><span>${label}</span></label>`;
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${safe(value)}">`;
const paused = () => state.paused || state.sitePaused;
const driverReady = () =>
  (!state.strict || state.application?.staff) &&
  state.application?.status === 'approved' &&
  !!state.application.checks?.training &&
  state.application.until > now();
const reviewLabel = (d) =>
  !d
    ? 'Request a driver check'
    : d.status === 'approved' && !d.checks?.training
      ? 'Renew with training'
      : state.strict && d.status === 'approved' && !d.staff
        ? 'Staff check required'
        : d.status === 'approved' && d.until <= now()
          ? 'Check expired'
          : {
              pending: 'Awaiting review',
              approved: 'Group checked',
              declined: 'Check declined',
              revoked: 'Approval revoked',
            }[d.status];
const passengerLimit = () => (practice ? 8 : (state.application?.capacity ?? 1));
function safetyStrip() {
  const next = state.queue.filter((d) => d.status === 'pending').length;
  return `<section class="safety-strip ${paused() ? 'on-hold' : ''}" aria-label="Group safety">
 <div class="row">${icon('shield')}<div><b>${paused() ? 'Bookings and starts paused' : next ? next + ' driver ' + (next === 1 ? 'check' : 'checks') + ' to review' : 'Driver checks'}</b>
 <small>${paused() ? 'Chat, cancellations and help remain available.' : state.application ? reviewLabel(state.application) + ' · ' + safe(state.application.vehicle) : 'A second account must review you before you drive.'}</small></div></div>
 <div class="row">${btn('drivers', next ? 'Review' : 'Driver checks', 'small alt')}${btn('safety', 'Safety &amp; help', 'text')}</div></section>`;
}
function carDetails(r) {
  if (practice) return '';
  if (r.sample && !r.valid) return '<div class="assurance hold">Practice rides disabled</div>';
  if (r.sample) return '<div class="assurance sample">Practice only · No driver review</div>';
  if (!r.vehicle) return '<div class="assurance hold">Earlier ride · Driver check unavailable</div>';
  const ok = r.valid;
  return `<div class="assurance ${ok ? '' : 'hold'}">${icon('shield')}<div><b>${safe(r.vehicle)}${r.tail ? ' · •••• ' + safe(r.tail) : ''}</b>
 <span>${ok ? (r.staff ? 'Staff review by ' : 'Checked by ') + safe(person(r.reviewer)) + ' in this group' : 'Check expired or revoked · Do not board'}</span></div></div>`;
}
function driverPanel() {
  const d = state.application;
  modal(
    'Driver checks',
    `<div class="stack safety">
 <p class="sub">Checks apply to this group only. ${state.strict ? 'A site operator must join your group and check original documents.' : 'A friend compares the original documents in person.'} RideMates has no government or background check service.</p>
 ${state.queue
   .map(
     (
       x,
     ) => `<div class="review"><b>${safe(person(x.member))}</b><p>${safe(x.vehicle)} · •••• ${x.tail}</p><p class="sub">${reviewLabel(x)}</p>
 ${btn('review', x.status === 'pending' ? 'Review driver' : 'View decision', 'small alt', x.id)}</div>`,
   )
   .join('')}
 <div class="review highlight"><small>YOUR VEHICLE</small><h3>${reviewLabel(d)}</h3>
 ${d ? `<p>${safe(d.vehicle)} · •••• ${d.tail} · ${d.capacity} passenger seats</p><p class="sub">Reviewer · ${safe(person(d.reviewer))}${d.status === 'approved' ? '<br>Valid until ' + stamp(d.until) + ' · ' + safe(d.source) : d.reason ? '<br>' + safe(d.reason) : ''}</p>` : ''}
 ${state.people.length < 2 ? `<p>Invite a ${state.strict ? 'site operator' : 'trusted friend'} to review you first.</p>${state.owner ? btn('invite', 'Invite friends', 'alt small') : ''}` : btn('application', d ? 'Request a new check' : 'Submit vehicle', 'small')}
 </div>
 ${
   state.owner
     ? `<details><summary>Group activity</summary>${
         state.audit.length
           ? state.audit
               .slice()
               .reverse()
               .map(
                 (e) =>
                   `<p class="sub">${stamp(e.at)} · ${safe(person(e.by))} · ${safe(e.event)} · ${safe(person(e.subject))}</p>`,
               )
               .join('')
           : 'No checks yet.'
       }</details>`
     : ''
 }
 </div>`,
  );
}
function application() {
  const d = state.application;
  modal(
    'Request a driver check',
    `<p class="sub">Use sample details in this pilot. Never upload ID, a licence number or an insurance document. A new request replaces your previous approval.</p>
 <form id="applyDriver">
 ${d ? hidden('previous', d.id) : ''}
 <label>Colour, make and model<input name="vehicle" required minlength="3" maxlength="45" placeholder="White Maruti Swift" value="${safe(d?.vehicle)}"></label>
 <div class="cols"><label>Last 4 plate digits<input name="tail" required inputmode="numeric" pattern="[0-9]{4}" maxlength="4" placeholder="1234" autocomplete="off"></label>
 <label>Passenger seats<select name="capacity">${Array.from({ length: 8 }, (_, i) => `<option ${(d?.capacity ?? 3) === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label></div>
 ${
   state.owner || state.strict
     ? `<label>${state.strict ? 'Choose a site operator' : 'Choose a trusted reviewer'}<select name="reviewer" required><option value="">Select a friend</option>${state.people
         .filter((p) => p.id !== state.me)
         .map((p) => `<option value="${p.id}">${safe(p.name)}</option>`)
         .join('')}</select></label>`
     : `<p>Reviewer · ${safe(state.people[0].name)} (host)</p>`
 }
 <p class="sub">Group members see the vehicle description on your offers. Your reviewer and booked passengers see the last four digits.</p>
 <div class="review stack"><b>Driver safety training</b><p>Check each person’s boarding code while safely parked. Check belts and seating. Never operate the phone while moving. If tired or unfit to drive, cancel and rest.</p>
 <label>When should you check codes?<select name="boardingRule" required><option value="">Choose one</option><option value="moving">On the way</option><option value="park">While safely parked</option></select></label>
 <label>You are too tired to drive. What next?<select name="unfitRule" required><option value="">Choose one</option><option value="cancel">Cancel the ride and rest</option><option value="continue">Continue to pickup</option></select></label></div>
 ${checkField('consent', 'I can show the originals and the vehicle to my reviewer in person.')}
 <button class="btn full">Send for review</button></form>`,
  );
}
function review(key) {
  const d = state.queue.find((x) => x.id === key);
  if (!d) return notify('Application changed. Reopen Driver checks.');
  const pending = d.status === 'pending';
  modal(
    'Review ' + person(d.member),
    `<div class="review"><h3>${safe(d.vehicle)}</h3><p>Plate ending ${d.tail} · ${d.capacity} passenger seats</p></div>
 <form id="reviewDriver">${hidden('member', d.member)}${hidden('application', d.id)}
 ${
   pending
     ? `<p class="sub">Compare originals with the person and car in front of you. You can use the official <a href="https://parivahan.gov.in/en/content/license-registration-details-page" target="_blank" rel="noreferrer">Parivahan service ↗</a> yourself. Do not enter ID numbers here. Decline if any check fails.</p>
 <label>Evidence inspected<select name="source" required><option value="">Choose source</option>${selection(['Physical originals', 'DigiLocker', 'mParivahan'])}</select></label>
 ${checkField('photo', 'I matched the person to their photo ID.')}
 ${checkField('licence', 'Their driving licence is current and covers this vehicle.')}
 ${checkField('registration', 'I matched the car and plate to its registration.')}
 ${checkField('insurance', 'I checked current insurance for this use.')}
 ${checkField('seats', 'I checked the passenger seat count and working belts.')}
 ${checkField('pollution', 'Pollution certificate is valid or this car is exempt.')}
 ${checkField('permit', 'I confirmed the vehicle can be used for this private trip.')}
 ${checkField('training', 'The driver passed the safety questions and demonstrated the boarding procedure.')}
 <details class="review" open><summary>Document review deadlines</summary><p class="sub">For each item choose the earlier of its expiry and group closure. For an exemption, use the group end.</p>
 ${['licence', 'registration', 'insurance', 'pollution'].map((k) => `<label>${k.charAt(0).toUpperCase() + k.slice(1)}<input type="datetime-local" name="${k}End" required min="${localInput(now() + 60000)}" max="${localInput(state.expires)}" value="${localInput(state.expires)}"></label>`).join('')}</details>
 <label>Review valid until · local time<input type="datetime-local" name="until" required min="${localInput(now() + 60000)}" max="${localInput(state.expires)}" value="${localInput(state.expires)}"></label>
 <p class="sub">Choose the earliest document expiry or the group end, whichever comes first.</p>
 <button class="btn full" value="approved">Approve for this group</button>
 <label>Reason if declining<select name="reason">${selection(['Unable to verify', 'Document mismatch', 'Expired or missing document', 'Safety concern', 'Other'])}</select></label><button class="btn alt full" formnovalidate value="declined">Decline check</button>`
     : `<p>${safe(d.source)} · ${d.training ? 'Safety training passed' : 'Earlier review'}</p>${Object.entries(
         d.expiries ?? {},
       )
         .map(([k, v]) => `<p>${safe(k)} · checked until ${stamp(v)}</p>`)
         .join(
           '',
         )}<p>Reviewed ${stamp(d.decided)} · expires ${stamp(d.until)}</p><p>Revoking this approval cancels the driver’s open offers, including reservations. A ride already in progress can still be finished.</p>
 <button class="btn red full" value="revoked">Revoke and cancel open rides</button>`
 }
 </form>`,
  );
}
function ticketBody(r) {
  const t = r.ticket;
  if (!t) return '';
  return `<div class="review highlight"><b>${t.checked ? 'Checked in' : t.locked ? 'Code locked' : 'Your boarding code'}</b>
 ${t.code ? `<strong class="digits">${t.code}</strong><p class="sub">Tell the driver in person only after matching the vehicle and driver. Never send this code in chat.</p>` : ''}
 <p class="sub">${t.checked ? 'If this was unexpected, reset the code before departure.' : t.locked ? 'Too many attempts. Reset the code with the driver present.' : ''}</p>
 ${btn('resetCode', 'Reset code', 'text', r.id + '|' + t.token)}</div>`;
}
function boarding(r) {
  modal(
    'Boarding',
    `<div id="boarding" data-ride="${r.id}" data-snapshot="${safe(JSON.stringify([r.ticket, r.checkins]))}">
 <h3>${route(r)}</h3>${carDetails(r)}
 ${
   r.booked
     ? ticketBody(r)
     : `<p class="sub">When safely parked, ask each passenger for the code displayed on their own device. Boarding opens 30 minutes before departure or immediately for a sample.</p>
 ${!r.passengers.length ? '<p class="note">No passengers booked yet.</p>' : ''}
 ${r.checkins
   .map(
     (t) => `<div class="review"><b>${safe(person(t.member))}</b>
 ${
   t.checked
     ? 'Checked in'
     : t.locked
       ? 'Ask them to reset their code'
       : `<form id="pin-${t.member}" class="pin-entry">${hidden('ride', r.id)}${hidden('member', t.member)}${hidden('ticket', t.token)}
 <label>Boarding code<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="off" required></label><button class="btn small">Check in</button></form>`
 }</div>`,
   )
   .join('')}
 ${
   r.checkins.length && r.checkins.every((t) => t.checked)
     ? `<form id="preflight">${hidden('ride', r.id)}
 <h3>Before you start</h3>
 ${checkField('fit', 'I am sober, rested and fit to drive.')}
 ${checkField('belts', 'The vehicle is roadworthy and everyone is belted.')}
 ${checkField('route', 'We confirmed the passengers, public stops and route.')}
 ${!r.sample && now() < r.departure - 1800000 ? '<p class="sub">Start opens 30 minutes before departure.</p>' : ''}
 <button class="btn full">Start ride</button></form>`
     : ''
 }`
 }
 </div>`,
  );
}
const emergency = `<div class="emergency"><div><b>Immediate danger?</b><p>India · Emergency services</p></div><a class="btn red small" href="tel:112">Call 112</a></div><p class="sub">Outside India, call your local emergency number. RideMates does not send alerts, track your location or dispatch help.</p>`;
function tripText(r) {
  return [
    'RideMates' + (r.sample ? ' · practice only' : ''),
    r.from + ' → ' + r.to,
    new Date(r.departure).toLocaleString(undefined, { timeZoneName: 'short' }),
    'Driver · ' + person(r.driver),
    r.vehicle ? r.vehicle + ' · plate ends ' + r.tail : 'No vehicle check',
    'Trip reference · ' + r.id.slice(0, 10),
  ].join('\n');
}
function safetyPanel(r) {
  const signed = auth && !practice;
  modal(
    'Safety & help',
    `<div class="stack safety">${emergency}
 ${
   r
     ? `<div class="review"><h3>${route(r)}</h3>${carDetails(r)}
 <p class="sub">Compare the car and plate before boarding. If anything differs, move to a public place and decline the ride.</p>
 <details><summary>Share trip details</summary><p class="sub">Send this one-time summary to a trusted contact. Check the details before sharing.</p>
 <pre id="summary">${safe(tripText(r))}</pre><div class="actions">${btn('copyTrip', 'Copy details', 'alt small')}${navigator.share ? btn('shareTrip', 'Share', 'small') : ''}</div></details>
 ${r.contacts.length ? btn('reportForm', 'Report a concern', 'alt full', r.id) : ''}</div>`
     : `<p>Meet in a busy public place. Match the driver and vehicle before sharing a boarding code. Tell someone you trust when to expect you.</p>`
 }
 ${signed ? btn('reports', 'My reports', 'alt full') : ''}
 ${!r && signed && state?.owner ? `<div class="review"><b>Host controls</b><p class="sub">Pause offers, bookings and departures for everyone in this group. You can still chat, cancel and finish active rides.</p>${btn('pauseGroup', state.paused ? 'Resume this group' : 'Pause this group', 'small alt', state.paused ? 'resume' : 'pause')}</div>` : ''}
 </div>`,
  );
}
function reportForm(r) {
  modal(
    'Report a concern',
    `<p class="sub">Private to site operators. This queue has no guaranteed response time and may be unstaffed. In danger in India? <a href="tel:112">Call 112</a> now.</p>
 <form id="report">${hidden('ride', r.id)}
 <label>Who is this about?<select name="member" required><option value="">Choose a participant</option>${r.contacts.map((p) => `<option value="${p.id}">${safe(p.name)}</option>`).join('')}</select></label>
 <label>Concern<select name="category" required><option value="">Choose a category</option>${['Unsafe driving', 'Vehicle mismatch', 'Harassment', 'Pickup safety', 'Lost item', 'Payment issue', 'Other'].map((c) => `<option>${c}</option>`).join('')}</select></label>
 <label>What happened? (optional)<textarea rows="3" name="detail" maxlength="350" placeholder="Brief facts only. Leave out ID numbers, contacts and addresses."></textarea></label>
 <p class="sub">The report links both accounts to the trip. It survives group deletion and stays visible for up to 30 days after closure. Submit once per person per ride.</p>
 <button class="btn full">Submit report</button></form>`,
  );
}
async function consoleAction(action, fields = {}) {
  if (busy) return;
  busy = true;
  try {
    const data = await api(action, { room: state?.room, ...fields });
    if (!dialog.open) return;
    if (action === 'report')
      return modal(
        'Report received',
        `<div class="stack safety"><p>Reference · <b>${data.ref.slice(0, 10)}</b></p><p>Check My reports for updates. For immediate danger, contact emergency services now.</p>${btn('reports', 'My reports', 'alt')}${emergency}</div>`,
      );
    if (action === 'myReports')
      return modal(
        'My reports',
        `<div class="stack safety">
     ${data.reports.map((x) => `<div class="review"><b>${safe(x.category)} · ${safe(x.status)}</b><p class="sub">${stamp(x.created)} · ${x.id.slice(0, 10)}</p>${safe(x.outcome)}</div>`).join('') || '<p>You have no reports here.</p>'}
     ${data.staff ? btn('operations', 'Operator console', 'ink') : ''}
     <details><summary>Operator enrolment</summary><p class="sub">Site owners can enrol a separate staff account using its reference. Keep this account reference private.</p><code>${data.reference}</code></details>
     </div>`,
      );
    const { cases, policy, holds } = data;
    modal(
      'Operator console',
      `<div class="stack safety">
    <div class="review"><b>Active groups · ${data.totals.openGroups}</b><p>${data.totals.memberships} memberships · ${data.totals.rides} rides</p><p>${data.totals.running} travelling · ${data.totals.cancelled} cancelled · ${data.totals.waiting} waiting for drivers</p></div>
    <p>Site bookings · <b>${policy.halted ? 'Paused' : 'Open'}</b></p>
    ${btn('policy', policy.halted ? 'Resume site bookings' : 'Pause site bookings', policy.halted ? 'alt' : 'red-line', policy.version + '|' + (policy.halted ? 'resume' : 'pause'))}
    ${holds.map((x) => `<div class="review">Restriction · ${x.id.slice(0, 10)} until ${stamp(x.closed_at + 604800000)}${btn('lift', 'Lift restriction', 'alt small', x.id)}</div>`).join('')}
    <p class="sub">Closing with “Restrictions applied” blocks the reported account from new bookings, offers, approvals and departures for 7 days. Confirm the incident independently first.</p>
    <div class="between"><b>Oldest open cases · up to 50</b>${btn('operations', 'Refresh', 'text')}</div>
    ${
      cases
        .map(
          (
            x,
          ) => `<div class="review"><b>${safe(x.category)} · ${safe(x.status)}</b><p class="sub">${stamp(x.created)} · ${x.id.slice(0, 10)}</p><p>${safe(x.detail)}</p>
     ${
       x.status === 'Received'
         ? btn('take', 'Start review', 'small', x.id)
         : `<form id="resolve-${x.id}">${hidden('ref', x.id)}
       <label>Outcome visible to reporter<select required name="outcome"><option value="">Select after follow-up</option><option>Contacted parties</option><option>Restrictions applied</option><option>Referred for help</option><option>Insufficient information</option></select></label>
       <button class="btn alt small">Close case</button></form>`
     }</div>`,
        )
        .join('') || '<p>No cases available to you.</p>'
    }
    </div>`,
    );
  } catch (e) {
    notify(e.message);
  } finally {
    busy = false;
  }
}
function safetySubmit(action, fields, button) {
  if (action === 'report') return consoleAction('report', fields);
  if (action.startsWith('resolve-')) return consoleAction('handleCase', { ...fields, next: 'Closed' });
  if (action === 'reviewDriver') fields.decision = button?.value;
  if (action === 'applyDriver') fields.capacity = Number(fields.capacity);
  for (const k of ['licenceEnd', 'registrationEnd', 'insuranceEnd', 'pollutionEnd'])
    if (fields[k]) fields[k] = new Date(fields[k]).getTime();
  if (fields.until) fields.until = new Date(fields.until).getTime();
  for (const k of [
    'pollution',
    'permit',
    'training',
    'photo',
    'licence',
    'registration',
    'insurance',
    'seats',
    'consent',
    'fit',
    'belts',
    'route',
  ])
    if (fields[k]) fields[k] = fields[k] === 'on';
  if (action.startsWith('pin-')) action = 'checkin';
  if (action === 'preflight') action = 'start';
  return change(action, fields, button);
}
async function safetyClick(act, key, el) {
  const r = state?.rides.find((item) => item.id === key);
  if (act === 'drivers') return driverPanel();
  if (act === 'application') return application();
  if (act === 'review') return review(key);
  if (act === 'boarding' && r) return boarding(r);
  if (act === 'arrive') return change('arrive', { ride: key }, el);
  if (act === 'resetCode') {
    const [ride, ticket] = key.split('|');
    return change('resetCode', { ride, ticket }, el);
  }
  if (act === 'safety') return safetyPanel(r);
  if (act === 'pauseGroup') return change('pauseGroup', { paused: key === 'pause' }, el);
  if (act === 'reportForm' && r) return reportForm(r);
  if (act === 'reports') return consoleAction('myReports');
  if (act === 'operations') return consoleAction('operations');
  if (act === 'lift' && window.confirm('Lift this seven-day account restriction?'))
    return consoleAction('liftRestriction', { ref: key });
  if (act === 'take') return consoleAction('handleCase', { ref: key, next: 'Reviewing' });
  if (act === 'policy') {
    const [version, mode] = key.split('|');
    if (
      window.confirm(
        (mode === 'pause' ? 'Pause' : 'Resume') + ' offers, bookings and departures for all groups?',
      )
    )
      return consoleAction('setPolicy', { version: Number(version), halted: mode === 'pause' });
  }
  if (['shareTrip', 'copyTrip'].includes(act)) {
    const text = $('summary').textContent;
    try {
      if (act === 'shareTrip') await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        el.textContent = 'Copied';
      }
    } catch (e) {
      if (e.name !== 'AbortError') notify('Select and copy the trip summary above.');
    }
  }
}
const safetyButtons = [
  'drivers',
  'application',
  'review',
  'boarding',
  'arrive',
  'resetCode',
  'safety',
  'pauseGroup',
  'reportForm',
  'reports',
  'operations',
  'take',
  'lift',
  'policy',
  'shareTrip',
  'copyTrip',
];
