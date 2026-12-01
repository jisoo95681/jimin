/** All DOM: search panel, date picker, floor price card, HUD, room card. */

import { BRAND } from './config.js';
import { won, nightsBetween } from './inventory.js';

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
const MONTHS = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];

const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const sameDay = (a, b) => a && b && a.getTime() === b.getTime();
const fmtDate = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`;

export class UI {
  constructor(handlers = {}) {
    this.h = handlers;
    this.el = {};
    const q = (id) => document.getElementById(id);
    for (const id of [
      'intro', 'brandMark', 'brandPlace', 'brandTagline',
      'fieldIn', 'fieldOut', 'valueIn', 'valueOut', 'nightsBadge',
      'calendar', 'calGrid', 'calTitle', 'calPrev', 'calNext',
      'adultsValue', 'childrenValue', 'searchBtn', 'searchMeta',
      'hud', 'clock', 'phase', 'backBtn', 'stageName',
      'floorCard', 'floorNum', 'floorType', 'floorCount', 'floorAvg', 'floorMin', 'floorHint',
      'viewTags', 'roomTip', 'roomCard', 'roomCardNum', 'roomCardType', 'roomCardMeta',
      'roomCardPrice', 'roomCardTotal', 'scrollHint', 'loader', 'loaderBar',
    ]) this.el[id] = q(id);

    this.el.brandMark.textContent = BRAND.mark;
    this.el.brandPlace.textContent = BRAND.place;
    this.el.brandTagline.textContent = BRAND.tagline;

    const today = startOfDay(new Date());
    this.stay = { checkIn: today, checkOut: addDays(today, 1), adults: 2, children: 0 };
    this.calMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    this.calTarget = 'in';
    this.today = today;

    this._wireFields();
    this._wireSteppers();
    this._wireButtons();
    this.renderStay();
  }

  /* ---------------- search panel ---------------- */

  _wireFields() {
    const open = (target) => (e) => {
      e.stopPropagation();
      this.calTarget = target;
      const anchor = target === 'in' ? this.stay.checkIn : this.stay.checkOut;
      this.calMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      this.el.calendar.hidden = false;
      this.el.fieldIn.classList.toggle('active', target === 'in');
      this.el.fieldOut.classList.toggle('active', target === 'out');
      this.renderCalendar();
    };
    this.el.fieldIn.addEventListener('click', open('in'));
    this.el.fieldOut.addEventListener('click', open('out'));
    this.el.calendar.addEventListener('click', (e) => e.stopPropagation());
    document.addEventListener('click', () => this.closeCalendar());
    this.el.calPrev.addEventListener('click', () => this.shiftMonth(-1));
    this.el.calNext.addEventListener('click', () => this.shiftMonth(1));
  }

  closeCalendar() {
    this.el.calendar.hidden = true;
    this.el.fieldIn.classList.remove('active');
    this.el.fieldOut.classList.remove('active');
  }

  shiftMonth(n) {
    this.calMonth = new Date(this.calMonth.getFullYear(), this.calMonth.getMonth() + n, 1);
    this.renderCalendar();
  }

  renderCalendar() {
    const grid = this.el.calGrid;
    grid.innerHTML = '';
    this.el.calTitle.textContent =
      `${this.calMonth.getFullYear()}년 ${MONTHS[this.calMonth.getMonth()]}`;

    const head = document.createElement('div');
    head.className = 'cal-week cal-head';
    for (const w of WEEKDAYS) {
      const s = document.createElement('span');
      s.textContent = w;
      head.appendChild(s);
    }
    grid.appendChild(head);

    const first = new Date(this.calMonth);
    const startPad = first.getDay();
    const daysInMonth = new Date(this.calMonth.getFullYear(), this.calMonth.getMonth() + 1, 0).getDate();
    let week = document.createElement('div');
    week.className = 'cal-week';
    for (let i = 0; i < startPad; i++) week.appendChild(document.createElement('span'));

    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(this.calMonth.getFullYear(), this.calMonth.getMonth(), day);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-day';
      btn.textContent = String(day);
      const past = date < this.today;
      if (past) btn.disabled = true;
      if (sameDay(date, this.stay.checkIn)) btn.classList.add('start');
      if (sameDay(date, this.stay.checkOut)) btn.classList.add('end');
      if (date > this.stay.checkIn && date < this.stay.checkOut) btn.classList.add('between');
      if (date.getDay() === 0) btn.classList.add('sun');
      btn.addEventListener('click', (e) => { e.stopPropagation(); this.pickDate(date); });
      week.appendChild(btn);
      if (week.children.length === 7) { grid.appendChild(week); week = document.createElement('div'); week.className = 'cal-week'; }
    }
    if (week.children.length) grid.appendChild(week);
  }

  pickDate(date) {
    if (this.calTarget === 'in') {
      this.stay.checkIn = date;
      if (this.stay.checkOut <= date) this.stay.checkOut = addDays(date, 1);
      this.calTarget = 'out';
      this.el.fieldIn.classList.remove('active');
      this.el.fieldOut.classList.add('active');
    } else {
      if (date <= this.stay.checkIn) {
        this.stay.checkIn = date;
        this.stay.checkOut = addDays(date, 1);
      } else {
        this.stay.checkOut = date;
        this.closeCalendar();
      }
    }
    this.renderStay();
    this.renderCalendar();
  }

  _wireSteppers() {
    document.querySelectorAll('[data-step]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const field = btn.dataset.field;
        const delta = Number(btn.dataset.step);
        const limits = field === 'adults' ? [1, 6] : [0, 4];
        this.stay[field] = Math.min(limits[1], Math.max(limits[0], this.stay[field] + delta));
        this.renderStay();
      });
    });
  }

  _wireButtons() {
    this.el.searchBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeCalendar();
      this.h.onSearch?.({ ...this.stay });
    });
    this.el.backBtn.addEventListener('click', () => this.h.onBack?.());
  }

  renderStay() {
    this.el.valueIn.textContent = fmtDate(this.stay.checkIn);
    this.el.valueOut.textContent = fmtDate(this.stay.checkOut);
    const n = nightsBetween(this.stay.checkIn, this.stay.checkOut);
    this.el.nightsBadge.textContent = `${n}박`;
    this.el.adultsValue.textContent = this.stay.adults;
    this.el.childrenValue.textContent = this.stay.children;
    const guests = this.stay.adults + this.stay.children;
    this.el.searchMeta.textContent =
      `${n}박 · 성인 ${this.stay.adults}명${this.stay.children ? ` · 어린이 ${this.stay.children}명` : ''} · 총 ${guests}명`;
    document.querySelectorAll('[data-field="adults"][data-step="-1"]').forEach((b) => (b.disabled = this.stay.adults <= 1));
    document.querySelectorAll('[data-field="adults"][data-step="1"]').forEach((b) => (b.disabled = this.stay.adults >= 6));
    document.querySelectorAll('[data-field="children"][data-step="-1"]').forEach((b) => (b.disabled = this.stay.children <= 0));
    document.querySelectorAll('[data-field="children"][data-step="1"]').forEach((b) => (b.disabled = this.stay.children >= 4));
  }

  /* ---------------- stage chrome ---------------- */

  setIntroVisible(v) {
    this.el.intro.classList.toggle('gone', !v);
    this.el.intro.setAttribute('aria-hidden', String(!v));
  }

  setStage(stage, label) {
    this.el.hud.dataset.stage = stage;
    this.el.backBtn.hidden = stage === 'search';
    this.el.stageName.textContent = label || '';
    this.el.viewTags.hidden = !['corridor', 'entering', 'leaving'].includes(stage);
    this.el.scrollHint.hidden = stage !== 'corridor';
  }

  setClock(time, phase) {
    this.el.clock.textContent = time;
    this.el.phase.textContent = phase;
  }

  setSearchBusy(busy) {
    this.el.searchBtn.disabled = busy;
    this.el.searchBtn.classList.toggle('busy', busy);
  }

  /* ---------------- floor card ---------------- */

  showFloorCard(summary, x, y) {
    const c = this.el.floorCard;
    if (!summary) { c.hidden = true; return; }
    c.hidden = false;
    this.el.floorNum.textContent = `${summary.floor}F`;
    this.el.floorType.textContent = summary.types.join(' · ');
    this.el.floorCount.textContent = `${summary.count}실`;
    this.el.floorAvg.textContent = won(summary.avgNightly);
    this.el.floorMin.textContent = `최저 ${won(summary.minNightly)}`;
    this.el.floorHint.textContent = `오션 ${summary.oceanCount} · 시티 ${summary.count - summary.oceanCount}`;
    c.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  hideFloorCard() { this.el.floorCard.hidden = true; }

  /* ---------------- corridor + room ---------------- */

  showRoomTip(room, x, y) {
    const t = this.el.roomTip;
    if (!room) { t.hidden = true; return; }
    t.hidden = false;
    t.innerHTML =
      `<strong>${room.number}</strong><span>${room.type}</span>` +
      `<em>${won(room.nightly)} <i>/ 박</i></em>`;
    t.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  showRoomCard(room, nights) {
    const c = this.el.roomCard;
    if (!room) { c.hidden = true; return; }
    c.hidden = false;
    this.el.roomCardNum.textContent = room.number;
    this.el.roomCardType.textContent = room.type;
    this.el.roomCardMeta.textContent = `${room.size}㎡ · ${room.bed} · 최대 ${room.capacity}인 · ${room.ocean ? '오션뷰' : '시티뷰'}`;
    this.el.roomCardPrice.textContent = won(room.nightly);
    this.el.roomCardTotal.textContent = `${nights}박 합계 ${won(room.nightly * nights)}`;
  }

  hideRoomCard() { this.el.roomCard.hidden = true; }

  setLoader(p) {
    if (p >= 1) { this.el.loader.classList.add('gone'); return; }
    this.el.loaderBar.style.transform = `scaleX(${Math.max(0.04, p)})`;
  }
}
