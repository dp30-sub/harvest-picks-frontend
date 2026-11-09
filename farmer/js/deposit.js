// farmer/js/deposit.js: page lifecycle: guard -> state -> load -> render -> bind
import { requireRole } from '../../shared/js/auth.js';
import { listCrops } from '../../api/products.api.js';
import { formatPoints, formatQuantity, formatDate } from '../../shared/js/format.js';
import { newIdempotencyKey } from '../../shared/js/http.js';
import { estimateDeposit, submitDeposit, listMyDeposits } from '../../api/barter.api.js';

const $ = (id) => document.getElementById(id);
const QTY_RE = /^\d+(\.\d{1,3})?$/; // backend: above 0, up to 3 decimals
const STATUS = {
  PENDING: ['Pending Verification', 'pill--warning'],
  APPROVED: ['Approved', 'pill--success'],
  REJECTED: ['Rejected', 'pill--error'],
};

// 1. STATE: single source of truth for the page
const state = {
  crops: [], cropId: '', quantity: '',
  estimate: null,          // server answer, never calculated here
  deposits: [], nextCursor: null,
  key: null,               // Idempotency-Key, made when the modal opens
  submitting: false,
};
let estimateTimer;
let estimateSeq = 0;       // ignores stale responses if the user types fast

// 2. LOAD
async function init() {
  if (!requireRole('FARMER')) return;
  bind();
  await Promise.allSettled([loadCrops(), loadDeposits(true)]);
}

async function loadCrops() {
  try {
    state.crops = (await listCrops()).crops;
  } catch (err) {
    $('crop').innerHTML = '<option value="">Could not load crops</option>';
    return;
  }
  renderCrops();
}

async function loadDeposits(reset = false) {
  $('list-state').textContent = 'Loading…';
  try {
    const res = await listMyDeposits({ cursor: reset ? undefined : state.nextCursor });
    state.deposits = reset ? res.deposits : [...state.deposits, ...res.deposits];
    state.nextCursor = res.nextCursor;
    $('list-state').textContent = state.deposits.length ? '' : 'No deposits yet.';
  } catch (err) {
    $('list-state').textContent = err.message || 'Could not load deposits.';
  }
  renderDeposits();
}

// 3. RENDER (user text only through textContent)
function renderCrops() {
  const sel = $('crop');
  sel.replaceChildren(new Option('Select a crop', ''));
  state.crops.forEach((c) => sel.add(new Option(`${c.name} · ${c.pointsPerUnit} AP/${c.unit}`, c.id)));
  sel.disabled = false;
}

function renderEstimate(note = '') {
  const e = state.estimate;
  $('estimate').textContent = e ? formatPoints(e.estimatedPoints) : '—';
  $('estimate-note').textContent = note || (e && !e.meetsMinimum ? 'Too small: must be worth at least 1 point.' : '');
  $('review-btn').disabled = !(e && e.meetsMinimum);
}

function renderDeposits() {
  const list = $('deposit-list');
  list.replaceChildren(...state.deposits.map((d) => {
    const li = document.createElement('li');
    li.className = 'deposit-item';
    const [label, cls] = STATUS[d.status] ?? [d.status, ''];
    const title = document.createElement('strong');
    title.textContent = d.cropName;
    const meta = document.createElement('span');
    meta.className = 'deposit-item__meta';
    meta.textContent = `${formatQuantity(d.quantity, d.unit)} · ~${formatPoints(d.estimatedPoints)} · ${formatDate(d.createdAt)}`;
    const pill = document.createElement('span');
    pill.className = `pill ${cls}`;
    pill.textContent = label; // never color alone
    li.append(title, meta, pill);
    if (d.status === 'REJECTED' && d.rejectionReason) {
      const why = document.createElement('p');
      why.className = 'deposit__note';
      why.textContent = `Reason: ${d.rejectionReason}`;
      li.append(why);
    }
    return li;
  }));
  $('more-btn').hidden = !state.nextCursor;
}

// 4. LIVE ESTIMATE (debounced)
function scheduleEstimate() {
  clearTimeout(estimateTimer);
  state.estimate = null;
  const err = $('qty-error');
  const q = state.quantity.trim();
  if (q && !QTY_RE.test(q)) {
    err.textContent = 'Enter a number, up to 3 decimals.'; err.hidden = false;
    return renderEstimate();
  }
  err.hidden = true;
  if (!state.cropId || !q || Number(q) <= 0) return renderEstimate();
  renderEstimate('Calculating…');
  const mine = ++estimateSeq;
  estimateTimer = setTimeout(async () => {
    try {
      const e = await estimateDeposit(state.cropId, q);
      if (mine !== estimateSeq) return; // stale
      state.estimate = e;
      renderEstimate();
    } catch (e) {
      if (mine !== estimateSeq) return;
      renderEstimate(e.message || 'Could not estimate.');
    }
  }, 400);
}

// 5. REVIEW MODAL + SUBMIT
function openReview() {
  state.key = newIdempotencyKey();       // new action -> new key; retries inside this modal reuse it
  const crop = state.crops.find((c) => c.id === state.cropId);
  $('m-crop').textContent = crop.name;
  $('m-qty').textContent = formatQuantity(state.quantity.trim(), crop.unit);
  $('m-points').textContent = formatPoints(state.estimate.estimatedPoints);
  $('m-error').hidden = true;
  $('review-modal').showModal();
}

async function confirmSubmit() {
  if (state.submitting) return;          // double-click guard
  state.submitting = true;
  $('m-confirm').disabled = true;
  $('m-confirm').textContent = 'Submitting…';
  try {
    const { deposit } = await submitDeposit(
      { cropId: state.cropId, quantity: state.quantity.trim() }, state.key);
    state.deposits.unshift(deposit);     // new deposit is PENDING; no points move yet
    renderDeposits();
    $('list-state').textContent = '';
    $('review-modal').close();
    resetForm();
  } catch (err) {
    const m = $('m-error');
    // use err.code for logic, show err.message. RETRY_LATER: same key, press again.
    m.textContent = err.code === 'RETRY_LATER' ? 'Server is busy. Please press Submit again.' : err.message;
    m.hidden = false;
  } finally {
    state.submitting = false;
    $('m-confirm').disabled = false;
    $('m-confirm').textContent = 'Submit deposit';
  }
}

function resetForm() {
  state.cropId = ''; state.quantity = ''; state.estimate = null;
  $('crop').value = ''; $('qty').value = '';
  renderEstimate();
}

// 6. BIND
function bind() {
  $('crop').addEventListener('change', (e) => {
    state.cropId = e.target.value;
    const crop = state.crops.find((c) => c.id === state.cropId);
    $('unit').textContent = crop ? crop.unit : 'kg';
    scheduleEstimate();
  });
  $('qty').addEventListener('input', (e) => { state.quantity = e.target.value; scheduleEstimate(); });
  $('review-btn').addEventListener('click', openReview);
  $('m-edit').addEventListener('click', () => $('review-modal').close());
  $('m-confirm').addEventListener('click', confirmSubmit);
  $('more-btn').addEventListener('click', () => loadDeposits(false));
  // Block Esc so the modal is only left through its two buttons
  $('review-modal').addEventListener('cancel', (e) => e.preventDefault());
}

init();