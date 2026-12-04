import {
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  onSnapshot,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  increment,
} from 'firebase/firestore';
import { auth, db } from './firebase.js';
import {
  esc,
  formatDate,
  getServiceImageSrc,
  buildCsvText,
  buildSlotDocId,
  computeAdminWalletMetrics,
  computeOverviewAnalytics,
  extractNumericPrice,
  isBoostActive,
} from './utils.js';

const root = document.getElementById('app');

const state = {
  user: null,
  profile: null,
  authMode: 'login', // 'login' | 'register'
  authError: '',
  authSuccess: '',
  authBusy: false,
  dataLimit: 500,
  theme: (typeof localStorage !== 'undefined' && localStorage.getItem('admin_theme')) || 'light',
  lang: (typeof localStorage !== 'undefined' && localStorage.getItem('admin_lang')) || 'en',
  tab: 'overview', // overview | wallet | payouts | categories | promos | services | users | bookings | transactions | feedbacks | complaints | chats
  serviceFilter: 'all', // all | Pending | Approved | Rejected
  userRoleFilter: 'all',
  bookingFilter: 'all',
  txFilter: 'all',
  payoutFilter: 'all',
  feedbackFilter: 'all',
  complaintFilter: 'all',
  search: '',
  services: [],
  categories: [],
  promos: [],
  mobileConfig: {
    minVersion: '1.0.0',
    latestVersion: '1.0.0',
    forceUpdate: false,
    maintenanceMode: false,
    maintenanceMessage: '',
    paymentMode: 'sandbox',
    mediaStorageMode: 'firestore_base64',
  },
  users: [],
  bookings: [],
  transactions: [],
  payouts: [],
  commissions: [],
  wallet: null,
  feedbacks: [],
  complaints: [],
  chats: [],
  activeChatId: null,
  messages: [],
  loadingData: true,
  selectedServiceId: null,
  selectedComplaintId: null,
  selectedKycUserId: null,
  selectedPayoutId: null,
  confirmDeleteId: null,
  confirmRejectId: null,
  toasts: [],
  unsubscribers: [],
  chatMsgUnsub: null,
  profileUnsub: null,
};

function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  state.theme = next;
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = next;
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('admin_theme', next);
  }
}

applyTheme(state.theme);

const ADMIN_URDU = {
  'Overview': 'جائزہ',
  'Admin Overview': 'ایڈمن جائزہ',
  'Admin Wallet': 'ایڈمن والٹ',
  'Admin Default Wallet & 10% Commissions': 'ایڈمن والٹ اور 10% کمیشن',
  'Payouts': 'ادائیگیاں',
  'Provider Payout Withdrawals': 'فراہم کنندہ کی ادائیگیاں',
  'Categories': 'کیٹیگریز',
  'Admin-Managed Service Categories': 'ایڈمن سروس کیٹیگریز',
  'Promo Codes': 'پرومو کوڈز',
  'Admin-Managed Promo Codes': 'ایڈمن پرومو کوڈز',
  'Services': 'سروسز',
  'Service Approvals & Listings': 'سروس کی منظوری اور فہرست',
  'Users': 'صارفین',
  'Users Directory': 'صارفین کی فہرست',
  'Bookings': 'بکنگز',
  'Bookings Management': 'بکنگ مینجمنٹ',
  'Transactions': 'لین دین',
  'Transaction History': 'لین دین کی تاریخ',
  'Feedbacks': 'جائزے',
  'Customer Feedbacks': 'صارفین کے جائزے',
  'Complaints': 'شکایات',
  'Disputes & Complaints': 'تنازعات اور شکایات',
  'Admin Chat': 'ایڈمن چیٹ',
  'Support & Provider Inbox': 'سپورٹ اور ان باکس',
  'Platform Ops': 'پلیٹ فارم سیٹنگز',
  'Platform Release & Infrastructure Ops': 'ایپ ریلیز اور سسٹم کنٹرول',
  'Elite Services Hub': 'ایلیٹ سروسز ہب',
  'Admin Control Panel': 'ایڈمن کنٹرول پینل',
  'Logout': 'لاگ آؤٹ',
  'Live Sync': 'لائیو سنک',
  'Manage Admin Wallet': 'والٹ مینج کریں',
  'Total Services': 'کل سروسز',
  'Pending Approvals': 'زیر التواء منظوری',
  'Approved Services': 'منظور شدہ سروسز',
  'Customers / Providers': 'صارفین / ماہرین',
  'Total Bookings': 'کل بکنگز',
  'Category Distribution': 'کیٹیگری تقسیم',
};

function tr(label) {
  if (state.lang !== 'ur') return label;
  return ADMIN_URDU[label] || label;
}

function applyLanguage(lang) {
  const next = lang === 'ur' ? 'ur' : 'en';
  state.lang = next;
  if (typeof document !== 'undefined') {
    document.documentElement.dir = next === 'ur' ? 'rtl' : 'ltr';
    document.documentElement.lang = next;
  }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('admin_lang', next);
  }
}

applyLanguage(state.lang);

function showToast(message, type = 'success') {
  const id = Date.now() + Math.random();
  state.toasts.push({ id, message, type });
  render();
  setTimeout(() => {
    state.toasts = state.toasts.filter((t) => t.id !== id);
    render();
  }, 3200);
}

function clearSubscriptions() {
  state.unsubscribers.forEach((u) => {
    try {
      u();
    } catch (_) { }
  });
  state.unsubscribers = [];
  if (state.chatMsgUnsub) {
    state.chatMsgUnsub();
    state.chatMsgUnsub = null;
  }
}

function subscribeAll() {
  clearSubscriptions();
  state.loadingData = true;
  const maxDocs = state.dataLimit || 250;

  const onSyncError = (label) => (err) => {
    state.loadingData = false;
    showToast(`${label} sync error: ${err?.message || 'Permission or network issue'}`, 'error');
    render();
  };

  const u1 = onSnapshot(query(collection(db, 'Services'), limit(maxDocs)), (snap) => {
    state.services = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.loadingData = false;
    render();
  }, onSyncError('Services'));

  const u2 = onSnapshot(query(collection(db, 'users'), limit(maxDocs)), (snap) => {
    state.users = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, onSyncError('Users'));

  const u3 = onSnapshot(query(collection(db, 'bookings'), limit(maxDocs)), (snap) => {
    state.bookings = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0));
    render();
  }, onSyncError('Bookings'));

  const u4 = onSnapshot(query(collection(db, 'transactions'), limit(maxDocs)), (snap) => {
    state.transactions = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0));
    render();
  }, onSyncError('Transactions'));

  const u5 = onSnapshot(query(collection(db, 'feedbacks'), limit(maxDocs)), (snap) => {
    state.feedbacks = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    render();
  }, onSyncError('Feedbacks'));

  const u6 = onSnapshot(query(collection(db, 'complaints'), limit(maxDocs)), (snap) => {
    state.complaints = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.created_at?.seconds || 0) - (a.created_at?.seconds || 0));
    render();
  }, onSyncError('Complaints'));

  const qChats = query(
    collection(db, 'chats'),
    where('users', 'array-contains', state.user.uid),
    limit(100)
  );
  const u7 = onSnapshot(qChats, (snap) => {
    state.chats = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort(
        (a, b) =>
          (b.lastMessageTime?.seconds || 0) - (a.lastMessageTime?.seconds || 0)
      );
    render();
  }, onSyncError('Chats'));

  const u8 = onSnapshot(query(collection(db, 'admin_commissions'), limit(maxDocs)), (snap) => {
    state.commissions = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    render();
  }, onSyncError('Commissions'));

  const u9 = onSnapshot(doc(db, 'platform_wallet', 'default'), async (snap) => {
    if (!snap.exists()) {
      const defaults = {
        accountTitle: 'Elite Services Hub Admin Account',
        bankName: 'Platform Default Wallet',
        accountNumber: 'ELITE-ADMIN-001',
        commissionRate: 0.1,
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'platform_wallet', 'default'), defaults, { merge: true }).catch(() => { });
      state.wallet = defaults;
    } else {
      state.wallet = snap.data();
    }
    render();
  }, onSyncError('Platform Wallet'));

  const u10 = onSnapshot(query(collection(db, 'payout_requests'), limit(maxDocs)), (snap) => {
    state.payouts = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    render();
  }, onSyncError('Payouts'));

  const u11 = onSnapshot(query(collection(db, 'categories'), limit(100)), (snap) => {
    state.categories = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    render();
  }, onSyncError('Categories'));

  const u12 = onSnapshot(query(collection(db, 'promo_codes'), limit(100)), (snap) => {
    state.promos = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(a.code || a.id).localeCompare(String(b.code || b.id)));
    render();
  }, onSyncError('Promo Codes'));

  const u13 = onSnapshot(doc(db, 'app_config', 'mobile'), (snap) => {
    if (snap.exists()) {
      state.mobileConfig = { ...state.mobileConfig, ...snap.data() };
      render();
    }
  }, onSyncError('Mobile Config'));

  state.unsubscribers.push(u1, u2, u3, u4, u5, u6, u7, u8, u9, u10, u11, u12, u13);
}

function openChat(chatId) {
  state.activeChatId = chatId;
  state.messages = [];
  if (state.chatMsgUnsub) {
    state.chatMsgUnsub();
    state.chatMsgUnsub = null;
  }

  // Clear unread counter for Admin
  updateDoc(doc(db, 'chats', chatId), {
    [`unreadCount.${state.user.uid}`]: 0,
  }).catch(() => { });

  const qMsgs = query(
    collection(db, 'chats', chatId, 'messages'),
    orderBy('timestamp', 'desc'),
    limit(300)
  );
  state.chatMsgUnsub = onSnapshot(qMsgs, (snap) => {
    const docsNewestFirst = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    state.messages = docsNewestFirst.reverse();
    for (const d of snap.docs) {
      const m = d.data() || {};
      if (m.senderId && m.senderId !== state.user.uid && m.isRead !== true) {
        updateDoc(doc(db, 'chats', chatId, 'messages', d.id), { isRead: true }).catch(() => { });
      }
    }
    render();
    const box = document.getElementById('chat-messages');
    if (box) box.scrollTop = box.scrollHeight;
  });
  render();
}

async function sendAdminNotification(userId, title, body, type, data = {}) {
  if (!userId) return;
  await addDoc(collection(db, 'notifications'), {
    userId,
    title,
    body,
    type,
    data,
    isRead: false,
    timestamp: serverTimestamp(),
  });
}

async function updateServiceStatus(serviceId, approvedStatus, isActive, rejectionReason = '') {
  try {
    const target = state.services.find((s) => s.id === serviceId);
    const payload = {
      approved_status: approvedStatus,
      is_active: isActive,
      updated_date: serverTimestamp(),
    };
    if (approvedStatus === 'Rejected') {
      payload.rejection_reason = rejectionReason || 'Please review your listing details and resubmit.';
    } else if (approvedStatus === 'Approved') {
      payload.rejection_reason = '';
    }
    await updateDoc(doc(db, 'Services', serviceId), payload);

    const providerId = target?.provider_id || target?.providerId;
    if (providerId) {
      const reasonSuffix =
        approvedStatus === 'Rejected' && payload.rejection_reason
          ? ` Reason: ${payload.rejection_reason}`
          : '';
      const reqBoost = Number.parseInt(target?.requested_boost_days ?? 0, 10) || 0;
      const boostSuffix =
        approvedStatus === 'Approved' && reqBoost > 0
          ? ` You can now activate your requested ${reqBoost}-Day Ad Boost from My Listings.`
          : '';
      await sendAdminNotification(
        providerId,
        `Service ${approvedStatus}`,
        `Your service "${target.title || 'Service'}" has been ${approvedStatus.toLowerCase()} by Admin.${reasonSuffix}${boostSuffix}`,
        'service_status',
        { serviceId }
      );
    }
    state.confirmRejectId = null;
    if (state.selectedServiceId === serviceId) state.selectedServiceId = null;
    showToast(`Service ${approvedStatus.toLowerCase()} (${isActive ? 'Live' : 'Hidden'}).`);
  } catch (err) {
    showToast(err.message || 'Failed to update service status.', 'error');
  }
}

async function removeService(serviceId) {
  try {
    await deleteDoc(doc(db, 'Services', serviceId));
    state.confirmDeleteId = null;
    if (state.selectedServiceId === serviceId) state.selectedServiceId = null;
    showToast('Service deleted permanently.');
  } catch (err) {
    showToast(err.message || 'Failed to delete service.', 'error');
  }
}

async function releaseBookingSlotIfAny(booking) {
  if (!booking?.serviceId || !booking?.scheduledDate || !booking?.scheduledTime) return;
  const slotId = buildSlotDocId(booking.serviceId, booking.scheduledDate, booking.scheduledTime);
  await deleteDoc(doc(db, 'booked_slots', slotId)).catch(() => { });
}

async function markBookingTransactionsAndCommissionRefunded(bookingId) {
  if (!bookingId) return 0;
  let paidNonTipTotal = 0;
  try {
    const qTx = query(collection(db, 'transactions'), where('bookingId', '==', bookingId));
    const snap = await getDocs(qTx);
    for (const d of snap.docs) {
      const td = d.data() || {};
      const titleLower = String(td.title || '').toLowerCase();
      const isTip = td.isTip === true || Number(td.commissionRate) === 0 || titleLower.includes('tip');
      if (isTip) continue;
      if (String(td.status || '').toLowerCase() === 'completed') {
        paidNonTipTotal += extractNumericPrice(td.amount);
        await updateDoc(doc(db, 'transactions', d.id), { status: 'Refunded' });
      }
    }
  } catch (_) { }
  await updateDoc(doc(db, 'admin_commissions', bookingId), {
    status: 'Refunded',
  }).catch(() => { });
  await updateDoc(doc(db, 'admin_commissions', `${bookingId}_extra`), {
    status: 'Refunded',
  }).catch(() => { });
  return paidNonTipTotal;
}

async function updateBookingStatus(bookingId, status) {
  try {
    const b = state.bookings.find((x) => x.id === bookingId);
    if (status === 'Refunded') {
      const pLower = String(b?.paymentStatus || '').trim().toLowerCase();
      const bLower = String(b?.bookingStatus || '').trim().toLowerCase();
      const isCashPending = pLower.includes('cash');
      const eligible =
        pLower === 'paid' ||
        pLower.includes('refund') ||
        (!isCashPending && (bLower === 'active' || bLower === 'completed'));
      if (!eligible) {
        showToast('Cannot refund an unpaid or pending-cash booking. Cancel it instead.', 'error');
        return;
      }
    }
    await updateDoc(doc(db, 'bookings', bookingId), {
      bookingStatus: status,
      ...(status === 'Refunded' ? { paymentStatus: 'Refunded' } : {}),
    });
    if (status === 'Cancelled' || status === 'Refunded') {
      await releaseBookingSlotIfAny(b);
    }
    if (status === 'Refunded') {
      const refundedAmt = await markBookingTransactionsAndCommissionRefunded(bookingId);
      if (b?.userId) {
        const qExisting = query(collection(db, 'transactions'), where('bookingId', '==', bookingId));
        const txSnap = await getDocs(qExisting);
        const alreadyLogged = txSnap.docs.some((d) =>
          String(d.data()?.title || '').toLowerCase().startsWith('refund issued:')
        );
        if (!alreadyLogged) {
          const fallbackAmt = extractNumericPrice(b.price);
          const finalRefundAmt = refundedAmt > 0 ? refundedAmt : fallbackAmt;
          await addDoc(collection(db, 'transactions'), {
            userId: b.userId,
            providerId: b.providerId || '',
            bookingId,
            title: `Refund Issued: ${b.title || 'Booking'}`,
            amount: String(Math.round(finalRefundAmt)),
            grossAmount: finalRefundAmt,
            platformFee: 0,
            commissionRate: 0,
            providerEarning: 0,
            paymentMethod: 'Admin Refund',
            status: 'Refunded',
            timestamp: serverTimestamp(),
          });
        }
      }
    }
    if (b?.userId) {
      await sendAdminNotification(
        b.userId,
        `Booking ${status}`,
        `Admin updated booking "${b.title || 'Service'}" to ${status}.`,
        'booking',
        { bookingId }
      );
    }
    if (b?.providerId) {
      await sendAdminNotification(
        b.providerId,
        `Booking ${status}`,
        `Admin updated booking "${b.title || 'Service'}" to ${status}.`,
        'booking',
        { bookingId }
      );
    }
    showToast(`Booking status updated to ${status}.`);
  } catch (err) {
    showToast(err.message || 'Failed to update booking.', 'error');
  }
}

async function toggleUserSuspension(userId, nextSuspended) {
  try {
    await updateDoc(doc(db, 'users', userId), {
      isSuspended: nextSuspended,
    });
    await sendAdminNotification(
      userId,
      nextSuspended ? 'Account Suspended' : 'Account Reactivated',
      nextSuspended
        ? 'Your account access has been suspended by Admin.'
        : 'Your account access has been restored by Admin.',
      'account_status',
      {}
    );
    showToast(nextSuspended ? 'User suspended.' : 'User reactivated.');
  } catch (err) {
    showToast(err.message || 'Failed to update user suspension.', 'error');
  }
}

async function resolveComplaint(complaintId, status, responseText, issueRefund = false) {
  try {
    const c = state.complaints.find((x) => x.id === complaintId);
    let refundRecorded = false;
    if (issueRefund && c?.booking_id) {
      const b = state.bookings.find((x) => x.id === c.booking_id);
      await updateDoc(doc(db, 'bookings', c.booking_id), {
        bookingStatus: 'Refunded',
        paymentStatus: 'Refunded',
      });
      await releaseBookingSlotIfAny(b);
      const refundedAmt = await markBookingTransactionsAndCommissionRefunded(c.booking_id);
      if (b?.userId || c.customer_id) {
        const qExisting = query(collection(db, 'transactions'), where('bookingId', '==', c.booking_id));
        const txSnap = await getDocs(qExisting);
        const alreadyLogged = txSnap.docs.some((d) =>
          String(d.data()?.title || '').toLowerCase().startsWith('refund issued:')
        );
        if (!alreadyLogged) {
          const fallbackAmt = extractNumericPrice(b?.price || c?.refund_amount || 0);
          const finalRefundAmt = refundedAmt > 0 ? refundedAmt : fallbackAmt;
          await addDoc(collection(db, 'transactions'), {
            userId: b?.userId || c.customer_id,
            providerId: b?.providerId || c.provider_id || '',
            bookingId: c.booking_id,
            title: `Refund Issued: ${b?.title || c.service_title || 'Booking'}`,
            amount: String(Math.round(finalRefundAmt)),
            grossAmount: finalRefundAmt,
            platformFee: 0,
            commissionRate: 0,
            providerEarning: 0,
            paymentMethod: 'Admin Refund',
            status: 'Refunded',
            timestamp: serverTimestamp(),
          });
        }
      }
      refundRecorded = true;
    }

    await updateDoc(doc(db, 'complaints', complaintId), {
      status: refundRecorded ? 'Refunded' : status,
      admin_response: responseText,
    });
    if (c?.customer_id) {
      const msg = refundRecorded
        ? `Your complaint was resolved with a booking refund.${responseText ? ` Note: ${responseText}` : ''}`
        : (responseText ? `Admin response: ${responseText}` : `Your complaint has been marked ${status}.`);
      await sendAdminNotification(
        c.customer_id,
        refundRecorded ? 'Complaint Resolved & Refunded' : `Complaint ${status}`,
        msg,
        'complaint_status',
        { complaintId, bookingId: c.booking_id || '' }
      );
    }
    state.selectedComplaintId = null;
    showToast(refundRecorded ? 'Complaint resolved & booking refunded.' : `Complaint marked ${status}.`);
  } catch (err) {
    showToast(err.message || 'Failed to update complaint.', 'error');
  }
}

async function processPayout(payoutId, nextStatus, payoutRef = '', adminNote = '') {
  try {
    const p = state.payouts.find((x) => x.id === payoutId);
    if (['paid', 'rejected'].includes(String(p?.status || '').toLowerCase())) {
      showToast('This payout request has already been finalized.', 'error');
      return;
    }
    const cleanRef = String(payoutRef || '').trim();
    if (nextStatus === 'Paid' && !cleanRef) {
      showToast('Enter a valid Transfer Reference ID before marking Paid.', 'error');
      return;
    }
    await updateDoc(doc(db, 'payout_requests', payoutId), {
      status: nextStatus,
      payoutRef: cleanRef || null,
      adminNote: String(adminNote || '').trim() || null,
      updatedAt: serverTimestamp(),
    });
    if (p?.providerId) {
      const msg =
        nextStatus === 'Paid'
          ? `Your payout request of PKR ${p.amount || 0} via ${p.method || ''} has been PAID.${payoutRef ? ` Ref: ${payoutRef}` : ''}`
          : `Your payout request of PKR ${p.amount || 0} was rejected.${adminNote ? ` Reason: ${adminNote}` : ''}`;
      await sendAdminNotification(
        p.providerId,
        nextStatus === 'Paid' ? 'Payout Disbursed' : 'Payout Request Update',
        msg,
        'payout_status',
        { payoutId }
      );
    }
    state.selectedPayoutId = null;
    showToast(`Payout marked as ${nextStatus}.`);
  } catch (err) {
    showToast(err.message || 'Failed to process payout.', 'error');
  }
}

const DEFAULT_CATEGORIES = [
  'Real Estate',
  'Car Rental',
  'House Rental',
  'Photography',
  'Cafe & Restaurants',
  'Flight Booking',
  'Visa Services',
  'Tour Packages',
];

async function createCategory(name, description = '') {
  const cleanName = String(name || '').trim();
  if (cleanName.length < 2) {
    showToast('Enter a valid category name (min 2 chars).', 'error');
    return;
  }
  const duplicate = state.categories.some(
    (c) => String(c.name || '').trim().toLowerCase() === cleanName.toLowerCase()
  );
  if (duplicate) {
    showToast('This category already exists.', 'error');
    return;
  }
  try {
    await addDoc(collection(db, 'categories'), {
      name: cleanName,
      description: String(description || '').trim(),
      isActive: true,
      createdAt: serverTimestamp(),
    });
    showToast(`Category "${cleanName}" created and live for Providers & Customers!`);
  } catch (err) {
    showToast(err.message || 'Failed to create category.', 'error');
  }
}

async function seedDefaultCategories() {
  try {
    for (const name of DEFAULT_CATEGORIES) {
      const exists = state.categories.some(
        (c) => String(c.name || '').trim().toLowerCase() === name.toLowerCase()
      );
      if (!exists) {
        await addDoc(collection(db, 'categories'), {
          name,
          description: 'Platform verified category',
          isActive: true,
          createdAt: serverTimestamp(),
        });
      }
    }
    showToast('Default categories synced to Firestore!');
  } catch (err) {
    showToast(err.message || 'Failed to seed categories.', 'error');
  }
}

async function toggleCategoryActive(categoryId, nextActive) {
  try {
    await updateDoc(doc(db, 'categories', categoryId), { isActive: nextActive });
    showToast(nextActive ? 'Category activated.' : 'Category hidden from dropdowns.');
  } catch (err) {
    showToast(err.message || 'Failed to update category.', 'error');
  }
}

async function deleteCategory(categoryId) {
  try {
    await deleteDoc(doc(db, 'categories', categoryId));
    showToast('Category deleted.');
  } catch (err) {
    showToast(err.message || 'Failed to delete category.', 'error');
  }
}

async function createPromoCode({ code, discountType, discountValue, firstOrderOnly, description }) {
  const cleanCode = String(code || '').trim().toUpperCase();
  const numVal = Number(discountValue);
  if (!cleanCode || !/^[A-Z0-9_-]{3,24}$/.test(cleanCode)) {
    showToast('Enter a valid promo code (3-24 uppercase letters/numbers).', 'error');
    return;
  }
  if (!Number.isFinite(numVal) || numVal <= 0) {
    showToast('Discount value must be greater than 0.', 'error');
    return;
  }
  if (discountType === 'percent' && numVal > 80) {
    showToast('Percentage discount cannot exceed 80%.', 'error');
    return;
  }
  try {
    await setDoc(doc(db, 'promo_codes', cleanCode), {
      code: cleanCode,
      discountType: discountType === 'flat' ? 'flat' : 'percent',
      discountValue: numVal,
      firstOrderOnly: Boolean(firstOrderOnly),
      description: String(description || '').trim(),
      isActive: true,
      createdAt: serverTimestamp(),
    });
    showToast(`Promo "${cleanCode}" saved & live in app!`);
  } catch (err) {
    showToast(err.message || 'Failed to save promo code.', 'error');
  }
}

async function seedDefaultPromos() {
  const defaults = [
    { code: 'ELITE10', discountType: 'percent', discountValue: 10, firstOrderOnly: false, description: '10% off on any service' },
    { code: 'SAVE200', discountType: 'flat', discountValue: 200, firstOrderOnly: false, description: 'Flat PKR 200 discount' },
    { code: 'WELCOME10', discountType: 'percent', discountValue: 10, firstOrderOnly: true, description: '10% off for first-time customers' },
  ];
  try {
    for (const p of defaults) {
      await setDoc(
        doc(db, 'promo_codes', p.code),
        { ...p, isActive: true, createdAt: serverTimestamp() },
        { merge: true }
      );
    }
    showToast('Default promo codes synced to Firestore!');
  } catch (err) {
    showToast(err.message || 'Failed to seed promo codes.', 'error');
  }
}

async function togglePromoActive(promoId, nextActive) {
  try {
    await updateDoc(doc(db, 'promo_codes', promoId), { isActive: nextActive });
    showToast(nextActive ? `Promo ${promoId} activated.` : `Promo ${promoId} paused.`);
  } catch (err) {
    showToast(err.message || 'Failed to update promo.', 'error');
  }
}

async function deletePromoCode(promoId) {
  try {
    await deleteDoc(doc(db, 'promo_codes', promoId));
    showToast(`Promo ${promoId} deleted.`);
  } catch (err) {
    showToast(err.message || 'Failed to delete promo.', 'error');
  }
}

async function saveMobileAppConfig(payload) {
  try {
    await setDoc(
      doc(db, 'app_config', 'mobile'),
      {
        minVersion: String(payload.minVersion || '1.0.0').trim(),
        latestVersion: String(payload.latestVersion || '1.0.0').trim(),
        forceUpdate: Boolean(payload.forceUpdate),
        maintenanceMode: Boolean(payload.maintenanceMode),
        maintenanceMessage: String(payload.maintenanceMessage || '').trim(),
        paymentMode: payload.paymentMode === 'live_webhook' ? 'live_webhook' : 'sandbox',
        mediaStorageMode: payload.mediaStorageMode === 'firebase_storage' ? 'firebase_storage' : 'firestore_base64',
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    showToast('Platform Release & Ops config synced to Firestore!');
  } catch (err) {
    showToast(err.message || 'Failed to save platform config.', 'error');
  }
}

async function removeFeedback(feedbackId) {
  try {
    const fb = state.feedbacks.find((x) => x.id === feedbackId);
    const serviceId = fb?.service_id || fb?.serviceId || '';
    await deleteDoc(doc(db, 'feedbacks', feedbackId));
    if (serviceId) {
      const snap = await getDocs(
        query(collection(db, 'feedbacks'), where('service_id', '==', serviceId))
      );
      if (snap.empty) {
        await updateDoc(doc(db, 'Services', serviceId), { rating: 0 }).catch(() => { });
      } else {
        const total = snap.docs.reduce((acc, d) => {
          const val = Number.parseFloat(d.data()?.rating ?? 0);
          return acc + (Number.isNaN(val) ? 0 : val);
        }, 0);
        const avg = Number((total / snap.docs.length).toFixed(1));
        await updateDoc(doc(db, 'Services', serviceId), { rating: avg }).catch(() => { });
      }
    }
    showToast('Feedback removed and rating recalculated.');
  } catch (err) {
    showToast(err.message || 'Failed to delete feedback.', 'error');
  }
}

function downloadCsv(filename, headers, rows) {
  const content = buildCsvText(headers, rows);
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function sendChatMessage(text) {
  const chat = state.chats.find((c) => c.id === state.activeChatId);
  if (!chat || !text.trim()) return false;
  const receiverId = (chat.users || []).find((u) => u !== state.user.uid) || '';

  try {
    await addDoc(collection(db, 'chats', chat.id, 'messages'), {
      senderId: state.user.uid,
      text: text.trim(),
      messageType: 'text',
      timestamp: serverTimestamp(),
      isRead: false,
    });

    const updates = {
      lastMessage: text.trim(),
      lastMessageTime: serverTimestamp(),
      lastSenderId: state.user.uid,
    };
    if (receiverId) {
      updates[`unreadCount.${receiverId}`] = increment(1);
    }
    await setDoc(doc(db, 'chats', chat.id), updates, { merge: true });

    if (receiverId) {
      await sendAdminNotification(
        receiverId,
        'New Message from Admin',
        text.trim(),
        'chat',
        { chatRoomId: chat.id, senderId: state.user.uid }
      );
    }
    return true;
  } catch (err) {
    showToast(err.message || 'Failed to send chat message.', 'error');
    return false;
  }
}

function getUserName(uid) {
  const u = state.users.find((x) => x.id === uid || x.uid === uid);
  return u?.name || u?.email || uid || 'Unknown';
}

function statusBadge(status) {
  const s = String(status || 'Pending');
  const lower = s.toLowerCase();
  if (lower === 'approved' || lower === 'active' || lower === 'completed' || lower === 'paid' || lower === 'verified' || lower === 'credited') {
    return `<span class="badge badge-approved">${esc(s)}</span>`;
  }
  if (lower === 'refunded') {
    return `<span class="badge badge-refunded">${esc(s)}</span>`;
  }
  if (lower === 'rejected' || lower === 'cancelled' || lower === 'unpaid' || lower === 'failed' || lower === 'refund requested') {
    return `<span class="badge badge-rejected">${esc(s)}</span>`;
  }
  return `<span class="badge badge-pending">${esc(s)}</span>`;
}

async function updateProviderKyc(uid, kycStatus) {
  try {
    await updateDoc(doc(db, 'users', uid), { kycStatus });
    await setDoc(doc(db, 'public_profiles', uid), { uid, kycStatus }, { merge: true }).catch(() => { });
    await sendAdminNotification(
      uid,
      `KYC ${kycStatus}`,
      kycStatus === 'Verified'
        ? 'Congratulations! Your CNIC & Skill KYC is verified. Your Verified/Gold badge is now live.'
        : 'Your KYC verification was not approved. Please upload a clearer CNIC/certificate photo.',
      'account_status',
      {}
    );
    state.selectedKycUserId = null;
    showToast(`Provider KYC marked as ${kycStatus}.`);
    render();
  } catch (err) {
    showToast(err.message || 'Failed to update KYC status.', 'error');
  }
}

function renderAuth() {
  root.innerHTML = `
    <div class="auth-shell">
      <div class="auth-card">
        <div class="brand-badge">Elite Services Hub • Admin</div>
        <h1 class="auth-title">Admin Sign In</h1>
        <p class="auth-sub">
          Sign in with an authorized Admin account to approve services and manage users.
        </p>

        ${state.authError ? `<div class="alert alert-error">${esc(state.authError)}</div>` : ''}
        ${state.authSuccess ? `<div class="alert alert-success">${esc(state.authSuccess)}</div>` : ''}

        <form id="auth-form">
          <div class="field">
            <label>Email</label>
            <input class="input" id="auth-email" type="email" placeholder="admin@example.com" required />
          </div>
          <div class="field">
            <label>Password</label>
            <input class="input" id="auth-password" type="password" placeholder="Minimum 6 characters" minlength="6" required />
          </div>
          <button class="btn btn-primary w-full" type="submit" ${state.authBusy ? 'disabled' : ''}>
            ${state.authBusy ? 'Please wait...' : 'Sign In'}
          </button>
        </form>

        <p style="margin-top:16px;text-align:center;font-size:12px;color:var(--muted);">
          New Admin accounts can only be granted by an existing Admin or via Firebase Console.
        </p>
      </div>
    </div>
  `;

  document.getElementById('auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    state.authBusy = true;
    state.authError = '';
    state.authSuccess = '';
    render();

    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      state.authError = err.message || 'Authentication failed';
    } finally {
      state.authBusy = false;
      render();
    }
  };
}

function renderOverview() {
  const pending = state.services.filter(
    (s) => (s.approved_status || 'Pending').toLowerCase() === 'pending'
  );
  const approved = state.services.filter(
    (s) => (s.approved_status || '').toLowerCase() === 'approved'
  );
  const customers = state.users.filter(
    (u) => String(u.role || '').toLowerCase() === 'customer'
  );
  const providers = state.users.filter((u) =>
    String(u.role || '').toLowerCase().includes('provider')
  );
  const walletMetrics = computeAdminWalletMetrics(state.transactions, state.commissions);
  const analytics = computeOverviewAnalytics(state.services, state.bookings);
  const bTotal = analytics.bookingBreakdown.total || 1;
  const bookingBars = [
    { label: 'Pending', count: analytics.bookingBreakdown.pending, color: '#d97706' },
    { label: 'Confirmed / Active', count: analytics.bookingBreakdown.activeOrConfirmed, color: '#0284c7' },
    { label: 'Completed', count: analytics.bookingBreakdown.completed, color: '#16a34a' },
    { label: 'Cancelled / Refunded', count: analytics.bookingBreakdown.cancelledOrRefunded, color: '#dc2626' },
  ];

  return `
    <div class="wallet-hero">
      <div>
        <div style="font-size:12px;opacity:0.86;font-weight:500;">Admin Default Account • 10% Commission + Ad Boosts</div>
        <div style="font-size:30px;font-weight:700;letter-spacing:-0.4px;margin:2px 0;" data-countup="${Math.round(walletMetrics.netWalletBalance)}" data-prefix="PKR ">PKR ${esc(walletMetrics.netWalletBalance.toLocaleString())}</div>
        <div style="font-size:12.5px;opacity:0.9;">
          10% Commissions: PKR ${esc(walletMetrics.commissionEarned.toLocaleString())} • Ad Boosts: PKR ${esc(walletMetrics.boostRevenue.toLocaleString())}
        </div>
      </div>
      <div style="display:flex;gap:10px;align-items:center;">
        <button class="btn" style="background:#fff;color:var(--teal);" data-goto-tab="wallet">${tr('Manage Admin Wallet')}</button>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">${tr('Total Services')}</div>
        <div class="stat-value" data-countup="${state.services.length}">${state.services.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">${tr('Pending Approvals')}</div>
        <div class="stat-value" data-countup="${pending.length}">${pending.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">${tr('Approved Services')}</div>
        <div class="stat-value" data-countup="${approved.length}">${approved.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">${tr('Customers / Providers')}</div>
        <div class="stat-value">${customers.length} / ${providers.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">${tr('Total Bookings')}</div>
        <div class="stat-value" data-countup="${state.bookings.length}">${state.bookings.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">${tr('Feedbacks')}</div>
        <div class="stat-value" data-countup="${state.feedbacks.length}">${state.feedbacks.length}</div>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px;margin-bottom:18px;">
      <div class="panel" style="margin-bottom:0;">
        <h3 style="margin-bottom:12px;">Category Distribution</h3>
        ${analytics.categoryDistribution.length === 0
      ? '<p style="color:var(--muted);font-size:13px;">No service categories available.</p>'
      : analytics.categoryDistribution
        .map(
          (cat) => `
            <div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px;">
                <span style="font-weight:600;">${esc(cat.name)}</span>
                <span style="color:var(--muted);">${cat.count} (${cat.pct}%)</span>
              </div>
              <div style="height:8px;background:#e2e8f0;border-radius:99px;overflow:hidden;">
                <div style="height:100%;width:${cat.pct}%;background:var(--teal);border-radius:99px;"></div>
              </div>
            </div>
          `
        )
        .join('')
    }
      </div>

      <div class="panel" style="margin-bottom:0;">
        <h3 style="margin-bottom:12px;">Booking Pipeline Breakdown</h3>
        ${bookingBars
      .map((row) => {
        const pct = Math.round((row.count / bTotal) * 100);
        return `
            <div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px;">
                <span style="font-weight:600;">${row.label}</span>
                <span style="color:var(--muted);">${row.count} (${pct}%)</span>
              </div>
              <div style="height:8px;background:#e2e8f0;border-radius:99px;overflow:hidden;">
                <div style="height:100%;width:${pct}%;background:${row.color};border-radius:99px;"></div>
              </div>
            </div>
          `;
      })
      .join('')}
      </div>
    </div>

    <div class="panel">
      <div class="toolbar">
        <h3>Pending Service Approvals (${pending.length})</h3>
        <button class="btn btn-outline btn-sm" data-goto-tab="services">Manage All Services</button>
      </div>
      ${pending.length === 0
      ? '<p style="color:var(--muted);font-size:13px;">No pending services right now.</p>'
      : renderServicesTable(pending.slice(0, 8))
    }
    </div>
  `;
}

function renderServicesTable(list) {
  if (list.length === 0) {
    return '<p style="color:var(--muted);font-size:13px;">No matching services found.</p>';
  }
  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Service</th>
            <th>Category</th>
            <th>Provider</th>
            <th>Price</th>
            <th>Status</th>
            <th>Active</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          ${list
      .map((s) => {
        const img = getServiceImageSrc(s);
        const status = s.approved_status || s.approvedStatus || 'Pending';
        const isActive = s.is_active ?? s.isActive ?? false;
        return `
                <tr>
                  <td>
                    <div style="display:flex;align-items:center;gap:10px;">
                      ${img
            ? `<img class="thumb" src="${esc(img)}" alt="" />`
            : `<div class="thumb"></div>`
          }
                      <div>
                        <div style="font-weight:600;">
                          ${esc(s.title || 'Untitled')}
                          ${isBoostActive(s)
            ? '<span class="badge badge-approved" style="margin-left:6px;font-size:10px;">Featured</span>'
            : (s.is_featured
              ? '<span class="badge badge-neutral" style="margin-left:6px;font-size:10px;">Boost Expired</span>'
              : (Number(s.requested_boost_days || 0) > 0
                ? `<span class="badge badge-pending" style="margin-left:6px;font-size:10px;">Boost Req: ${esc(s.requested_boost_days)}d</span>`
                : ''))
          }
                        </div>
                        <div style="font-size:11.5px;color:var(--muted);">${esc(s.location || '')}</div>
                      </div>
                    </div>
                  </td>
                  <td>${esc(s.category_id || s.categoryId || '-')}</td>
                  <td>${esc(getUserName(s.provider_id || s.providerId))}</td>
                  <td>PKR ${esc(s.price || '0')}</td>
                  <td>${statusBadge(status)}</td>
                  <td>${isActive ? '<span class="badge badge-approved">Live</span>' : '<span class="badge badge-neutral">Hidden</span>'}</td>
                  <td>
                    <div class="actions-row">
                      <button class="btn btn-outline btn-sm" data-view-service="${esc(s.id)}">View</button>
                      <button class="btn btn-success btn-sm" data-approve="${esc(s.id)}">Approve</button>
                      <button class="btn btn-danger btn-sm" data-reject="${esc(s.id)}">Reject</button>
                      <button class="btn btn-outline btn-sm" data-toggle-active="${esc(s.id)}" data-current-active="${isActive ? '1' : '0'}" data-current-status="${esc(status)}">
                        ${isActive ? 'Deactivate' : 'Activate'}
                      </button>
                      <button class="btn btn-ghost btn-sm" data-delete-service="${esc(s.id)}">Delete</button>
                    </div>
                  </td>
                </tr>
              `;
      })
      .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderServicesTab() {
  const q = state.search.toLowerCase();
  const filtered = state.services.filter((s) => {
    const status = String(s.approved_status || s.approvedStatus || 'Pending');
    const matchesStatus =
      state.serviceFilter === 'all' ||
      status.toLowerCase() === state.serviceFilter.toLowerCase();
    const matchesSearch =
      !q ||
      String(s.title || '').toLowerCase().includes(q) ||
      String(s.category_id || '').toLowerCase().includes(q) ||
      String(s.location || '').toLowerCase().includes(q) ||
      (Array.isArray(s.searchKeywords) &&
        s.searchKeywords.some((kw) => String(kw).toLowerCase().includes(q)));
    return matchesStatus && matchesSearch;
  });

  return `
    <div class="panel">
      <div class="toolbar">
        <div class="tabs">
          ${['all', 'Pending', 'Approved', 'Inactive', 'Rejected']
      .map(
        (f) =>
          `<button class="tab-btn ${state.serviceFilter === f ? 'active' : ''}" data-service-filter="${f}">${f === 'all' ? 'All' : f}</button>`
      )
      .join('')}
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <input class="input" id="search-input" style="max-width:240px;" placeholder="Search services..." value="${esc(state.search)}" />
          <button class="btn btn-outline btn-sm" id="export-services-csv">Export CSV</button>
        </div>
      </div>
      ${renderServicesTable(filtered)}
    </div>
  `;
}

function renderUsersTab() {
  const q = state.search.toLowerCase();
  const filtered = state.users.filter((u) => {
    const role = String(u.role || '');
    const matchesRole =
      state.userRoleFilter === 'all' ||
      (state.userRoleFilter === 'provider' && role.toLowerCase().includes('provider')) ||
      role.toLowerCase() === state.userRoleFilter.toLowerCase();
    const matchesSearch =
      !q ||
      String(u.name || '').toLowerCase().includes(q) ||
      String(u.email || '').toLowerCase().includes(q) ||
      String(u.phone || '').toLowerCase().includes(q);
    return matchesRole && matchesSearch;
  });

  return `
    <div class="panel">
      <div class="toolbar">
        <div class="tabs">
          ${[
      ['all', 'All'],
      ['customer', 'Customers'],
      ['provider', 'Service Providers'],
      ['admin', 'Admins'],
    ]
      .map(
        ([val, label]) =>
          `<button class="tab-btn ${state.userRoleFilter === val ? 'active' : ''}" data-user-filter="${val}">${label}</button>`
      )
      .join('')}
        </div>
        <input class="input" id="search-input" style="max-width:260px;" placeholder="Search users..." value="${esc(state.search)}" />
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Phone</th>
              <th>Role</th>
              <th>Status</th>
              <th>KYC</th>
              <th>Manage Role</th>
              <th>Access</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
      .map(
        (u) => `
              <tr>
                <td style="font-weight:600;">${esc(u.name || '-')}</td>
                <td>${esc(u.email || '-')}</td>
                <td>${esc(u.phone || '-')}</td>
                <td><span class="badge badge-neutral">${esc(u.role || '-')}</span></td>
                <td>
                  ${u.isSuspended
            ? '<span class="badge badge-rejected">Suspended</span>'
            : (u.isOnline ? '<span class="badge badge-approved">Online</span>' : '<span class="badge badge-neutral">Offline</span>')}
                </td>
                <td>
                  ${u.kycStatus === 'Verified'
            ? '<span class="badge badge-approved">Verified</span>'
            : (u.kycStatus === 'Pending'
              ? `<button class="btn btn-outline btn-sm" data-review-kyc="${esc(u.id)}">Review KYC</button>`
              : (u.kycStatus === 'Rejected'
                ? `<button class="btn btn-outline btn-sm" data-review-kyc="${esc(u.id)}">Rejected</button>`
                : '<span style="color:var(--muted);font-size:12px;">-</span>'))}
                </td>
                <td>
                  <select class="input" style="width:150px;padding:6px 8px;" data-user-role="${esc(u.id)}" ${u.id === state.user.uid ? 'disabled' : ''}>
                    ${['Customer', 'ServiceProvider', 'Admin']
            .map(
              (r) => {
                const rl = String(u.role || '').trim().toLowerCase();
                const isProviderRole = ['serviceprovider', 'service provider', 'service_provider', 'provider'].includes(rl);
                const isSelected = rl === r.toLowerCase() || (r === 'ServiceProvider' && isProviderRole);
                return `<option value="${r}" ${isSelected ? 'selected' : ''}>${r}</option>`;
              }
            )
            .join('')}
                  </select>
                </td>
                <td>
                  <button class="btn ${u.isSuspended ? 'btn-success' : 'btn-danger'} btn-sm" data-toggle-suspend="${esc(u.id)}" data-next-suspended="${u.isSuspended ? '0' : '1'}" ${u.id === state.user.uid ? 'disabled' : ''}>
                    ${u.isSuspended ? 'Unsuspend' : 'Suspend'}
                  </button>
                </td>
              </tr>
            `
      )
      .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderBookingsTab() {
  const q = state.search.toLowerCase();
  const filtered = state.bookings.filter((b) => {
    const st = String(b.bookingStatus || 'Pending');
    const matchesStatus =
      state.bookingFilter === 'all' ||
      st.toLowerCase() === state.bookingFilter.toLowerCase();
    const customerName = getUserName(b.userId).toLowerCase();
    const providerName = getUserName(b.providerId).toLowerCase();
    const matchesSearch =
      !q ||
      String(b.title || '').toLowerCase().includes(q) ||
      String(b.location || '').toLowerCase().includes(q) ||
      customerName.includes(q) ||
      providerName.includes(q);
    return matchesStatus && matchesSearch;
  });

  return `
    <div class="panel">
      <div class="toolbar">
        <div class="tabs">
          ${['all', 'Pending', 'Confirmed', 'Active', 'Completed', 'Cancelled', 'Refunded']
      .map(
        (f) =>
          `<button class="tab-btn ${state.bookingFilter === f ? 'active' : ''}" data-booking-filter="${f}">${f === 'all' ? `All (${state.bookings.length})` : f}</button>`
      )
      .join('')}
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <input class="input" id="search-input" style="max-width:220px;" placeholder="Search bookings..." value="${esc(state.search)}" />
          <button class="btn btn-outline btn-sm" id="export-bookings-csv">Export CSV</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Service</th>
              <th>Customer</th>
              <th>Provider</th>
              <th>Schedule</th>
              <th>Price</th>
              <th>Status</th>
              <th>Update</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
      .map(
        (b) => `
              <tr>
                <td>
                  <div style="font-weight:600;">${esc(b.title || '-')}</div>
                  <div style="font-size:11.5px;color:var(--muted);">${esc(b.location || '')}</div>
                </td>
                <td>${esc(getUserName(b.userId))}</td>
                <td>${esc(getUserName(b.providerId))}</td>
                <td>${esc(b.scheduledDate ? `${b.scheduledDate} ${b.scheduledTime || ''}` : '-')}</td>
                <td>PKR ${esc(b.price || '0')}</td>
                <td>
                  <div style="display:flex;flex-direction:column;gap:4px;align-items:flex-start;">
                    ${statusBadge(b.bookingStatus || 'Pending')}
                    ${statusBadge(b.paymentStatus || ((b.bookingStatus === 'Active' || b.bookingStatus === 'Completed') ? 'Paid' : 'Unpaid'))}
                  </div>
                </td>
                <td>
                  <select class="input" style="width:140px;padding:6px 8px;" data-booking-status="${esc(b.id)}">
                    ${['Pending', 'Confirmed', 'Active', 'Completed', 'Cancelled', 'Refunded']
            .map(
              (st) =>
                `<option value="${st}" ${(b.bookingStatus || 'Pending') === st ? 'selected' : ''}>${st}</option>`
            )
            .join('')}
                  </select>
                </td>
              </tr>
            `
      )
      .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderTransactionsTab() {
  const q = state.search.toLowerCase();
  const filtered = state.transactions.filter((t) => {
    const st = String(t.status || 'Completed');
    const matchesStatus =
      state.txFilter === 'all' ||
      st.toLowerCase() === state.txFilter.toLowerCase();
    const userName = getUserName(t.userId).toLowerCase();
    const matchesSearch =
      !q ||
      String(t.title || '').toLowerCase().includes(q) ||
      userName.includes(q);
    return matchesStatus && matchesSearch;
  });

  return `
    <div class="panel">
      <div class="toolbar">
        <div class="tabs">
          ${['all', 'Completed', 'Pending', 'Refunded']
      .map(
        (f) =>
          `<button class="tab-btn ${state.txFilter === f ? 'active' : ''}" data-tx-filter="${f}">${f === 'all' ? `All (${state.transactions.length})` : f}</button>`
      )
      .join('')}
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <input class="input" id="search-input" style="max-width:220px;" placeholder="Search transactions..." value="${esc(state.search)}" />
          <button class="btn btn-outline btn-sm" id="export-transactions-csv">Export CSV</button>
        </div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Title</th>
              <th>User</th>
              <th>Gross</th>
              <th>Admin 10%</th>
              <th>Provider Net (90%)</th>
              <th>Status</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
      .map((t) => {
        const titleLower = String(t.title || '').toLowerCase();
        const isBoost = titleLower.startsWith('ad boost');
        const isTip = !isBoost && (t.isTip === true || Number(t.commissionRate) === 0 || titleLower.includes('tip'));
        const isRefund = String(t.status || '').trim().toLowerCase() === 'refunded';
        const gross = Number(t.grossAmount ?? extractNumericPrice(t.amount));
        const fee = isBoost
          ? gross
          : ((isTip || isRefund) ? 0 : Number(t.platformFee ?? (gross * 0.1).toFixed(2)));
        const net = isBoost
          ? 0
          : (isTip ? gross : (isRefund ? 0 : Number(t.providerEarning ?? (gross - fee).toFixed(2))));
        return `
              <tr>
                <td style="font-weight:600;">
                  ${esc(t.title || '-')}
                  ${t.transactionRef ? `<div style="font-size:11px;color:#16a34a;font-weight:600;margin-top:2px;">Ref: ${esc(t.transactionRef)}</div>` : ''}
                </td>
                <td>${esc(getUserName(t.userId))}</td>
                <td>PKR ${esc(t.amount || '0')}</td>
                <td><span class="badge badge-approved">PKR ${esc(fee.toFixed(0))}${isBoost ? ' (Ad)' : ''}</span></td>
                <td>${isBoost ? '-' : `PKR ${esc(net.toFixed(0))}`}</td>
                <td>${statusBadge(t.status || 'Completed')}</td>
                <td>${esc(formatDate(t.timestamp))}</td>
              </tr>
            `;
      })
      .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderWalletTab() {
  const walletMetrics = computeAdminWalletMetrics(state.transactions, state.commissions);
  const w = state.wallet || {
    accountTitle: 'Elite Services Hub Admin Account',
    bankName: 'Platform Default Wallet',
    accountNumber: 'ELITE-ADMIN-001',
    commissionRate: 0.1,
  };

  return `
    <div class="wallet-hero">
      <div>
        <div style="font-size:12px;opacity:0.86;font-weight:500;">${esc(w.accountTitle)} • ${esc(w.bankName)} (${esc(w.accountNumber)})</div>
        <div style="font-size:32px;font-weight:700;margin:4px 0;">PKR ${esc(walletMetrics.netWalletBalance.toLocaleString())}</div>
        <div style="font-size:12.5px;opacity:0.9;">Auto-credited by default from every booking (10% Commission) & Ad Boost payment</div>
      </div>
    </div>

    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">10% Booking Commissions</div>
        <div class="stat-value">PKR ${esc(walletMetrics.commissionEarned.toLocaleString())}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Ad Boost Revenue (100%)</div>
        <div class="stat-value">PKR ${esc(walletMetrics.boostRevenue.toLocaleString())}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Gross Booking Volume</div>
        <div class="stat-value">PKR ${esc(walletMetrics.grossBookingVolume.toLocaleString())}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Refunded / Adjusted</div>
        <div class="stat-value" style="color:var(--danger);">PKR ${esc(walletMetrics.refundedTotal.toLocaleString())}</div>
      </div>
    </div>

    <div class="panel">
      <div class="toolbar">
        <h3>Admin Default Account Settings</h3>
        <span class="badge badge-approved">Fixed Rate: 10%</span>
      </div>
      <form id="wallet-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;align-items:end;">
        <div class="field" style="margin:0;">
          <label>Account Title</label>
          <input class="input" id="wallet-title" value="${esc(w.accountTitle || '')}" required />
        </div>
        <div class="field" style="margin:0;">
          <label>Bank / Wallet Provider</label>
          <input class="input" id="wallet-bank" value="${esc(w.bankName || '')}" required />
        </div>
        <div class="field" style="margin:0;">
          <label>Account / IBAN Number</label>
          <input class="input" id="wallet-number" value="${esc(w.accountNumber || '')}" required />
        </div>
        <div>
          <button class="btn btn-primary w-full" type="submit">Save Default Account</button>
        </div>
      </form>
    </div>

    <div class="panel">
      <div class="toolbar">
        <h3>10% Commission Ledger (${state.commissions.length})</h3>
      </div>
      ${state.commissions.length === 0
      ? '<p style="color:var(--muted);font-size:13px;">No booking commission entries recorded yet. Every new Customer booking payment automatically adds 10% here.</p>'
      : `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Service / Booking</th>
              <th>Customer</th>
              <th>Provider</th>
              <th>Gross</th>
              <th>Admin 10%</th>
              <th>Provider 90%</th>
              <th>Status</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            ${state.commissions
        .map(
          (c) => `
              <tr>
                <td style="font-weight:600;">${esc(c.serviceTitle || c.bookingId || '-')}</td>
                <td>${esc(getUserName(c.customerId))}</td>
                <td>${esc(getUserName(c.providerId))}</td>
                <td>PKR ${esc(c.grossAmount || 0)}</td>
                <td><span class="badge badge-approved">+ PKR ${esc(c.platformFee || 0)}</span></td>
                <td>PKR ${esc(c.providerEarning || 0)}</td>
                <td>${statusBadge(c.status || 'Credited')}</td>
                <td>${esc(formatDate(c.createdAt))}</td>
              </tr>
            `
        )
        .join('')}
          </tbody>
        </table>
      </div>
      `
    }
    </div>
  `;
}

function renderFeedbacksTab() {
  const q = state.search.toLowerCase();
  const filtered = state.feedbacks.filter((f) => {
    const st = String(f.status || 'Pending');
    const matchesStatus =
      state.feedbackFilter === 'all' ||
      st.toLowerCase() === state.feedbackFilter.toLowerCase();
    const providerName = getUserName(f.provider_id).toLowerCase();
    const matchesSearch =
      !q ||
      String(f.comment || '').toLowerCase().includes(q) ||
      providerName.includes(q);
    return matchesStatus && matchesSearch;
  });

  return `
    <div class="panel">
      <div class="toolbar">
        <div class="tabs">
          ${['all', 'Pending', 'Reviewed']
      .map(
        (f) =>
          `<button class="tab-btn ${state.feedbackFilter === f ? 'active' : ''}" data-feedback-filter="${f}">${f === 'all' ? `All (${state.feedbacks.length})` : f}</button>`
      )
      .join('')}
        </div>
        <input class="input" id="search-input" style="max-width:220px;" placeholder="Search feedbacks..." value="${esc(state.search)}" />
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Rating</th>
              <th>Comment</th>
              <th>Provider</th>
              <th>Image</th>
              <th>Date</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
      .map((f) => {
        const img = getServiceImageSrc(f);
        return `
                  <tr>
                    <td><span class="badge badge-pending">★ ${esc(f.rating ?? 0)}</span></td>
                    <td>${esc(f.comment || '-')}</td>
                    <td>${esc(getUserName(f.provider_id))}</td>
                    <td>${img ? `<img class="thumb" src="${esc(img)}" alt="" />` : '-'}</td>
                    <td>${esc(formatDate(f.created_at))}</td>
                    <td><button class="btn btn-danger btn-sm" data-delete-feedback="${esc(f.id)}">Remove</button></td>
                  </tr>
                `;
      })
      .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderComplaintsTab() {
  const q = state.search.toLowerCase();
  const filtered = state.complaints.filter((c) => {
    const st = String(c.status || 'Open');
    const matchesStatus =
      state.complaintFilter === 'all' ||
      st.toLowerCase() === state.complaintFilter.toLowerCase();
    const customerName = getUserName(c.customer_id).toLowerCase();
    const providerName = getUserName(c.provider_id).toLowerCase();
    const matchesSearch =
      !q ||
      String(c.subject || '').toLowerCase().includes(q) ||
      String(c.reason || '').toLowerCase().includes(q) ||
      String(c.service_title || '').toLowerCase().includes(q) ||
      customerName.includes(q) ||
      providerName.includes(q);
    return matchesStatus && matchesSearch;
  });

  return `
    <div class="panel">
      <div class="toolbar">
        <div class="tabs">
          ${['all', 'Open', 'In Review', 'Resolved', 'Refunded']
      .map(
        (f) =>
          `<button class="tab-btn ${state.complaintFilter === f ? 'active' : ''}" data-complaint-filter="${f}">${f === 'all' ? `All (${state.complaints.length})` : f}</button>`
      )
      .join('')}
        </div>
        <input class="input" id="search-input" style="max-width:220px;" placeholder="Search complaints..." value="${esc(state.search)}" />
      </div>
      ${filtered.length === 0
      ? '<p style="color:var(--muted);font-size:13px;">No complaints match the current filter.</p>'
      : `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Subject</th>
              <th>Service</th>
              <th>Customer</th>
              <th>Provider</th>
              <th>Status</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
        .map(
          (c) => `
              <tr>
                <td>
                  <div style="font-weight:600;">${esc(c.subject || '-')}</div>
                  <div style="font-size:11.5px;color:var(--muted);">${esc(c.reason || '')}</div>
                </td>
                <td>${esc(c.service_title || c.booking_id || '-')}</td>
                <td>${esc(getUserName(c.customer_id))}</td>
                <td>${esc(getUserName(c.provider_id))}</td>
                <td>${statusBadge(c.status || 'Open')}</td>
                <td>
                  <button class="btn btn-outline btn-sm" data-view-complaint="${esc(c.id)}">Respond</button>
                </td>
              </tr>
            `
        )
        .join('')}
          </tbody>
        </table>
      </div>
      `
    }
    </div>
  `;
}

function renderPayoutsTab() {
  const q = state.search.toLowerCase();
  const filtered = state.payouts.filter((p) => {
    const st = String(p.status || 'Pending');
    const matchesStatus =
      state.payoutFilter === 'all' ||
      st.toLowerCase() === state.payoutFilter.toLowerCase();
    const provider = String(p.providerName || getUserName(p.providerId)).toLowerCase();
    const matchesSearch =
      !q ||
      provider.includes(q) ||
      String(p.method || '').toLowerCase().includes(q) ||
      String(p.accountNumber || '').toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  return `
    <div class="panel">
      <div class="toolbar">
        <div class="tabs">
          ${['all', 'Pending', 'Paid', 'Rejected']
      .map(
        (f) =>
          `<button class="tab-btn ${state.payoutFilter === f ? 'active' : ''}" data-payout-filter="${f}">${f === 'all' ? `All (${state.payouts.length})` : f}</button>`
      )
      .join('')}
        </div>
        <input class="input" id="search-input" style="max-width:220px;" placeholder="Search payouts..." value="${esc(state.search)}" />
      </div>
      ${filtered.length === 0
      ? '<p style="color:var(--muted);font-size:13px;">No payout requests match the current filter.</p>'
      : `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Provider</th>
              <th>Method & Account</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Requested</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            ${filtered
        .map(
          (p) => `
              <tr>
                <td style="font-weight:600;">${esc(p.providerName || getUserName(p.providerId))}</td>
                <td>
                  <div style="font-weight:600;">${esc(p.method || '-')}</div>
                  <div style="font-size:11.5px;color:var(--muted);">${esc(p.accountTitle || '')} • ${esc(p.accountNumber || '')}</div>
                  ${p.payoutRef ? `<div style="font-size:11px;color:#16a34a;font-weight:600;">Ref: ${esc(p.payoutRef)}</div>` : ''}
                </td>
                <td style="font-weight:700;">PKR ${esc(p.amount || 0)}</td>
                <td>${statusBadge(p.status || 'Pending')}</td>
                <td>${esc(formatDate(p.createdAt))}</td>
                <td>
                  <button class="btn btn-outline btn-sm" data-process-payout="${esc(p.id)}">
                    ${String(p.status || 'Pending') === 'Pending' ? 'Process' : 'Details'}
                  </button>
                </td>
              </tr>
            `
        )
        .join('')}
          </tbody>
        </table>
      </div>
      `
    }
    </div>
  `;
}

function renderCategoriesTab() {
  return `
    <div class="panel">
      <div class="toolbar">
        <h3>Add Service Category (Visible to All Providers & Customers)</h3>
        <button class="btn btn-outline btn-sm" id="seed-categories-btn">Sync Default 8 Categories</button>
      </div>
      <form id="category-form" style="display:grid;grid-template-columns:1fr 1.4fr auto;gap:10px;align-items:end;">
        <div class="field" style="margin:0;">
          <label>Category Name</label>
          <input class="input" id="cat-name-input" placeholder="e.g. Solar Installation, AC Repair" required />
        </div>
        <div class="field" style="margin:0;">
          <label>Description (optional)</label>
          <input class="input" id="cat-desc-input" placeholder="Short description for admin record" />
        </div>
        <button class="btn btn-primary" type="submit">Add Category</button>
      </form>
    </div>

    <div class="panel">
      <div class="toolbar">
        <h3>Active & Hidden Categories (${state.categories.length})</h3>
      </div>
      ${state.categories.length === 0
      ? '<p style="color:var(--muted);font-size:13px;">No custom Firestore categories yet — click "Sync Default 8 Categories" or add a new one above so Admin strictly controls all service categories.</p>'
      : `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Category Name</th>
              <th>Description</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.categories
        .map(
          (c) => `
              <tr>
                <td style="font-weight:600;">${esc(c.name || '-')}</td>
                <td style="color:var(--muted);font-size:12.5px;">${esc(c.description || '-')}</td>
                <td>${c.isActive !== false ? '<span class="badge badge-approved">Active</span>' : '<span class="badge badge-neutral">Hidden</span>'}</td>
                <td>
                  <div class="actions-row">
                    <button class="btn btn-outline btn-sm" data-toggle-category="${esc(c.id)}" data-next-cat-active="${c.isActive !== false ? '0' : '1'}">
                      ${c.isActive !== false ? 'Hide' : 'Activate'}
                    </button>
                    <button class="btn btn-danger btn-sm" data-delete-category="${esc(c.id)}">Delete</button>
                  </div>
                </td>
              </tr>
            `
        )
        .join('')}
          </tbody>
        </table>
      </div>
      `
    }
    </div>
  `;
}

function renderPromosTab() {
  return `
    <div class="panel">
      <div class="toolbar">
        <h3>Create / Update Promo Code (Live in Mobile Checkout)</h3>
        <button class="btn btn-outline btn-sm" id="seed-promos-btn">Sync Default 3 Promos</button>
      </div>
      <form id="promo-form" style="display:grid;grid-template-columns:1fr 0.9fr 0.9fr 1.2fr auto;gap:10px;align-items:end;flex-wrap:wrap;">
        <div class="field" style="margin:0;">
          <label>Code</label>
          <input class="input" id="promo-code-input" placeholder="e.g. SUMMER15" style="text-transform:uppercase;" required />
        </div>
        <div class="field" style="margin:0;">
          <label>Type</label>
          <select class="input" id="promo-type-input">
            <option value="percent">Percent (%)</option>
            <option value="flat">Flat (PKR)</option>
          </select>
        </div>
        <div class="field" style="margin:0;">
          <label>Discount Value</label>
          <input class="input" id="promo-value-input" type="number" min="1" placeholder="e.g. 15 or 300" required />
        </div>
        <div class="field" style="margin:0;">
          <label>Description</label>
          <input class="input" id="promo-desc-input" placeholder="Seasonal offer" />
        </div>
        <div style="display:flex;align-items:center;gap:10px;">
          <label style="display:flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;white-space:nowrap;">
            <input type="checkbox" id="promo-first-only-input" />
            1st Order Only
          </label>
          <button class="btn btn-primary" type="submit">Save Promo</button>
        </div>
      </form>
    </div>

    <div class="panel">
      <div class="toolbar">
        <h3>Platform Promo Codes (${state.promos.length})</h3>
      </div>
      ${state.promos.length === 0
      ? '<p style="color:var(--muted);font-size:13px;">No promo codes yet — click "Sync Default 3 Promos" or create one above.</p>'
      : `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Discount</th>
              <th>Rule</th>
              <th>Description</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.promos
        .map((p) => {
          const code = p.code || p.id;
          const isFlat = String(p.discountType || '').toLowerCase() === 'flat';
          const dispVal = isFlat ? `PKR ${p.discountValue || 0}` : `${p.discountValue || 0}%`;
          return `
              <tr>
                <td style="font-weight:700;letter-spacing:0.03em;">${esc(code)}</td>
                <td><span class="badge badge-approved">${esc(dispVal)}</span></td>
                <td>${p.firstOrderOnly ? '<span class="badge badge-pending">First Order</span>' : '<span class="badge badge-neutral">All Users</span>'}</td>
                <td style="color:var(--muted);font-size:12.5px;">${esc(p.description || '-')}</td>
                <td>${p.isActive !== false ? '<span class="badge badge-approved">Active</span>' : '<span class="badge badge-neutral">Paused</span>'}</td>
                <td>
                  <div class="actions-row">
                    <button class="btn btn-outline btn-sm" data-toggle-promo="${esc(p.id)}" data-next-promo-active="${p.isActive !== false ? '0' : '1'}">
                      ${p.isActive !== false ? 'Pause' : 'Activate'}
                    </button>
                    <button class="btn btn-danger btn-sm" data-delete-promo="${esc(p.id)}">Delete</button>
                  </div>
                </td>
              </tr>
            `;
        })
        .join('')}
          </tbody>
        </table>
      </div>
      `
    }
    </div>
  `;
}

function renderPlatformOpsTab() {
  const cfg = state.mobileConfig || {};
  return `
    <div class="panel">
      <div class="toolbar">
        <h3>Mobile Release Gate, Maintenance & Payment Infrastructure</h3>
        <span class="badge ${cfg.maintenanceMode ? 'badge-rejected' : 'badge-approved'}">
          ${cfg.maintenanceMode ? 'Maintenance Active' : 'Platform Live'}
        </span>
      </div>
      <form id="platform-ops-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;">
        <div class="field" style="margin:0;">
          <label>Min Supported App Version</label>
          <input class="input" id="ops-min-version" value="${esc(cfg.minVersion || '1.0.0')}" placeholder="1.0.0" required />
        </div>
        <div class="field" style="margin:0;">
          <label>Latest App Version</label>
          <input class="input" id="ops-latest-version" value="${esc(cfg.latestVersion || '1.0.0')}" placeholder="1.0.0" required />
        </div>
        <div class="field" style="margin:0;">
          <label>Payment Gateway Mode</label>
          <select class="input" id="ops-payment-mode">
            <option value="sandbox" ${cfg.paymentMode !== 'live_webhook' ? 'selected' : ''}>Sandbox / Format Verification</option>
            <option value="live_webhook" ${cfg.paymentMode === 'live_webhook' ? 'selected' : ''}>Live Merchant Webhook (Functions)</option>
          </select>
        </div>
        <div class="field" style="margin:0;">
          <label>Media Storage Mode</label>
          <select class="input" id="ops-media-mode">
            <option value="firestore_base64" ${cfg.mediaStorageMode !== 'firebase_storage' ? 'selected' : ''}>Firestore Bounded Base64 (Free Spark)</option>
            <option value="firebase_storage" ${cfg.mediaStorageMode === 'firebase_storage' ? 'selected' : ''}>Firebase Storage CDN (Blaze)</option>
          </select>
        </div>
        <div class="field" style="margin:0;grid-column:1 / -1;">
          <label>Banner / Maintenance / Force-Update Notice</label>
          <input class="input" id="ops-message" value="${esc(cfg.maintenanceMessage || '')}" placeholder="Shown inside SplashScreen gate when Force Update or Maintenance is active" />
        </div>
        <div style="grid-column:1 / -1;display:flex;flex-wrap:wrap;align-items:center;gap:18px;">
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;">
            <input type="checkbox" id="ops-force-update" ${cfg.forceUpdate ? 'checked' : ''} />
            Enforce Minimum Version Gate
          </label>
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;">
            <input type="checkbox" id="ops-maintenance" ${cfg.maintenanceMode ? 'checked' : ''} />
            Enable Maintenance Lock
          </label>
          <button class="btn btn-primary" type="submit">Save & Publish Config</button>
        </div>
      </form>
    </div>

    <div class="panel">
      <h3 style="margin-bottom:10px;">Cloud Functions & Infrastructure Modules Status</h3>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Infrastructure Module</th>
              <th>Implementation Artifact</th>
              <th>Activation Requirement</th>
            </tr>
          </thead>
          <tbody>
            <tr><td><strong>Admin JWT Custom Claims</strong></td><td><code>functions/index.js → syncAdminCustomClaim</code></td><td><span class="badge badge-approved">Deploy Functions</span></td></tr>
            <tr><td><strong>FCM Push Dispatch Trigger</strong></td><td><code>functions/index.js → onNotificationCreated</code></td><td><span class="badge badge-approved">Deploy Functions + FCM Key</span></td></tr>
            <tr><td><strong>500K Search Token Indexer</strong></td><td><code>functions/index.js → onServiceWriteIndex</code></td><td><span class="badge badge-approved">Deploy Functions</span></td></tr>
            <tr><td><strong>Server 90/10 Ledger Audit</strong></td><td><code>functions/index.js → onTransactionCreated</code></td><td><span class="badge badge-approved">Deploy Functions</span></td></tr>
            <tr><td><strong>Merchant Webhook HMAC</strong></td><td><code>functions/index.js → paymentWebhook</code></td><td><span class="badge badge-pending">Set PAYMENT_WEBHOOK_SECRET</span></td></tr>
            <tr><td><strong>App Check Referral Callable</strong></td><td><code>functions/index.js → claimReferralBonus</code></td><td><span class="badge badge-pending">Enable Play Integrity</span></td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderChatMessageHtml(m) {
  const isMine = m.senderId === state.user.uid;
  const imgSrc = m.mediaBase64 ? getServiceImageSrc({ image_base64: m.mediaBase64 }) : '';
  let contentHtml = esc(m.text);

  if (m.messageType === 'image' && imgSrc) {
    contentHtml = '<img src="' + esc(imgSrc) + '" style="max-width:200px;border-radius:8px;display:block;margin-bottom:4px;" /><div>' + esc(m.text) + '</div>';
  } else if (m.messageType === 'document') {
    const docImg = imgSrc ? '<img src="' + esc(imgSrc) + '" style="max-width:180px;border-radius:6px;margin-top:4px;" />' : '';
    contentHtml = '<div><strong>📄 ' + esc(m.fileName || 'Document') + '</strong></div><div style="font-size:12px;opacity:0.9;">' + esc(m.text) + '</div>' + docImg;
  } else if (m.messageType === 'location') {
    const gps = m.latitude ? '<div style="font-size:11px;opacity:0.85;">GPS: ' + esc(m.latitude) + ', ' + esc(m.longitude) + '</div>' : '';
    contentHtml = '<div>📍 <strong>' + esc(m.locationLabel || m.text) + '</strong></div>' + gps;
  } else if (m.messageType === 'call') {
    contentHtml = '<div>📞 ' + esc(m.text) + '</div>';
  }

  let ticks = '';
  if (isMine) {
    const tickColor = m.isRead ? '#38bdf8' : 'rgba(255,255,255,0.7)';
    ticks = '<span style="margin-left:6px;font-size:10px;color:' + tickColor + ';">' + (m.isRead ? '✓✓' : '✓') + '</span>';
  }

  return '<div class="msg ' + (isMine ? 'mine' : 'theirs') + '">' + contentHtml + ticks + '</div>';
}

function renderChatsTab() {
  const activeChat = state.chats.find((c) => c.id === state.activeChatId);
  const activeOtherId = activeChat
    ? (activeChat.users || []).find((u) => u !== state.user.uid) || ''
    : '';
  const activeName = activeChat
    ? activeChat.userInfo?.[activeOtherId]?.name || getUserName(activeOtherId)
    : '';

  return `
    <div class="chat-shell">
      <div class="chat-list">
        ${state.chats.length === 0
      ? '<p style="padding:16px;color:var(--muted);font-size:13px;">No support messages yet.</p>'
      : state.chats
        .map((c) => {
          const otherId = (c.users || []).find((u) => u !== state.user.uid) || '';
          const otherInfo = c.userInfo?.[otherId];
          const name = otherInfo?.name || getUserName(otherId);
          const unread = c.unreadCount?.[state.user.uid] || 0;
          return `
                    <button class="chat-item ${c.id === state.activeChatId ? 'active' : ''}" data-open-chat="${esc(c.id)}">
                      <div style="display:flex;justify-content:space-between;align-items:center;">
                        <strong style="font-size:13px;">${esc(name)}</strong>
                        ${unread > 0 ? `<span class="badge badge-pending">${unread}</span>` : ''}
                      </div>
                      ${c.serviceTitle ? `<div style="margin:3px 0;"><span class="badge badge-neutral" style="font-size:10px;">Service: ${esc(c.serviceTitle)}</span></div>` : ''}
                      <div style="font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
                        ${esc(c.lastMessage || 'No messages yet')}
                      </div>
                    </button>
                  `;
        })
        .join('')
    }
      </div>
      <div class="chat-box">
        ${!activeChat
      ? '<div style="margin:auto;color:var(--muted);font-size:13px;">Select a conversation to reply</div>'
      : `
          <div class="chat-header">
            <span>Chat with ${esc(activeName)}</span>
            ${activeChat.serviceTitle ? `<span class="badge badge-neutral">${esc(activeChat.serviceTitle)}</span>` : ''}
          </div>
          <div class="chat-messages" id="chat-messages">
            ${state.messages.map((m) => renderChatMessageHtml(m)).join('')}
          </div>
          <form class="chat-form" id="chat-form">
            <input class="input" id="chat-input" type="text" placeholder="Type reply..." autocomplete="off" required />
            <button class="btn btn-primary" type="submit">Send</button>
          </form>
        `
    }
      </div>
    </div>
  `;
}

function renderModalsAndToasts() {
  let modalHtml = '';
  if (state.selectedServiceId) {
    const s = state.services.find((x) => x.id === state.selectedServiceId);
    if (s) {
      const img = getServiceImageSrc(s);
      const status = s.approved_status || s.approvedStatus || 'Pending';
      modalHtml = `
        <div class="modal-backdrop" id="modal-backdrop">
          <div class="modal-card">
            <div class="modal-header">
              <h3>${esc(s.title || 'Service Details')}</h3>
              <button class="btn btn-ghost btn-sm" id="close-modal">Close</button>
            </div>
            ${img ? `<img class="modal-img" src="${esc(img)}" alt="" />` : ''}
            <div class="detail-grid">
              <div class="detail-label">Category</div><div>${esc(s.category_id || '-')}</div>
              <div class="detail-label">Provider</div><div>${esc(getUserName(s.provider_id || s.providerId))}</div>
              <div class="detail-label">Price</div><div>PKR ${esc(s.price || '0')}</div>
              <div class="detail-label">Location</div><div>${esc(s.location || '-')}</div>
              <div class="detail-label">Status</div><div>${statusBadge(status)}</div>
              <div class="detail-label">Available Days</div><div>${esc(s.available_days || '-')}</div>
              <div class="detail-label">Requested Boost</div><div>${Number(s.requested_boost_days || 0) > 0 ? `${esc(s.requested_boost_days)} Days (unlocks after approval)` : 'None'}</div>
              <div class="detail-label">Account No.</div><div>${esc(s.account_number || '-')}</div>
              ${s.rejection_reason
          ? `<div class="detail-label">Rejection Reason</div><div style="color:var(--danger);font-weight:500;">${esc(s.rejection_reason)}</div>`
          : ''
        }
            </div>
            <div style="font-size:13px;color:var(--muted);margin-bottom:16px;">
              <strong>Description:</strong><br/>${esc(s.description || 'No description provided.')}
            </div>
            <div class="actions-row">
              <button class="btn btn-success btn-sm" data-approve="${esc(s.id)}">Approve</button>
              <button class="btn btn-danger btn-sm" data-reject="${esc(s.id)}">Reject</button>
            </div>
          </div>
        </div>
      `;
    }
  } else if (state.selectedComplaintId) {
    const c = state.complaints.find((x) => x.id === state.selectedComplaintId);
    if (c) {
      const evImg = c.evidence_image_base64 ? getServiceImageSrc({ image_base64: c.evidence_image_base64 }) : '';
      modalHtml = `
        <div class="modal-backdrop" id="modal-backdrop">
          <div class="modal-card" style="max-width:480px;">
            <div class="modal-header">
              <h3>Resolve Complaint / Dispute</h3>
              <button class="btn btn-ghost btn-sm" id="close-modal">Close</button>
            </div>
            <p style="font-size:13px;margin-bottom:6px;"><strong>Subject:</strong> ${esc(c.subject)}</p>
            <p style="font-size:12.5px;color:var(--muted);margin-bottom:10px;">${esc(c.reason)}</p>
            ${evImg ? `<img src="${esc(evImg)}" alt="Evidence" style="width:100%;max-height:180px;object-fit:cover;border-radius:10px;margin-bottom:10px;border:1px solid var(--border);" />` : ''}
            <textarea class="input" id="complaint-response-input" rows="3" placeholder="Write official Admin response...">${esc(c.admin_response || '')}</textarea>
            <div class="actions-row" style="justify-content:flex-end;margin-top:14px;flex-wrap:wrap;gap:6px;">
              <button class="btn btn-outline btn-sm" id="close-modal-2">Cancel</button>
              <button class="btn btn-outline btn-sm" id="confirm-review-complaint-btn">In Review</button>
              ${c.booking_id
          ? '<button class="btn btn-danger btn-sm" id="confirm-refund-complaint-btn">Resolve & Refund</button>'
          : ''
        }
              <button class="btn btn-success btn-sm" id="confirm-resolve-complaint-btn">Mark Resolved</button>
            </div>
          </div>
        </div>
      `;
    }
  } else if (state.selectedKycUserId) {
    const u = state.users.find((x) => x.id === state.selectedKycUserId);
    if (u) {
      const kycImg = u.kycDocBase64 ? getServiceImageSrc({ image_base64: u.kycDocBase64 }) : '';
      modalHtml = `
        <div class="modal-backdrop" id="modal-backdrop">
          <div class="modal-card" style="max-width:460px;">
            <div class="modal-header">
              <h3>Provider KYC Verification</h3>
              <button class="btn btn-ghost btn-sm" id="close-modal">Close</button>
            </div>
            <p style="font-size:13px;margin-bottom:4px;"><strong>Provider:</strong> ${esc(u.name || u.email || '-')}</p>
            <p style="font-size:12.5px;margin-bottom:4px;"><strong>Skill Title:</strong> ${esc(u.kycSkillTitle || '-')}</p>
            <p style="font-size:12.5px;margin-bottom:10px;"><strong>CNIC Last 4 Digits:</strong> ****-${esc(u.kycCnicLast4 || '----')}</p>
            ${kycImg ? `<img src="${esc(kycImg)}" alt="KYC Document" style="width:100%;max-height:220px;object-fit:contain;border-radius:10px;margin-bottom:12px;border:1px solid var(--border);background:#f8fafc;" />` : '<p style="font-size:12px;color:var(--muted);">No ID image attached.</p>'}
            <div class="actions-row" style="justify-content:flex-end;margin-top:14px;">
              <button class="btn btn-outline btn-sm" id="close-modal-2">Cancel</button>
              <button class="btn btn-danger btn-sm" id="confirm-reject-kyc-btn">Reject KYC</button>
              <button class="btn btn-success btn-sm" id="confirm-verify-kyc-btn">Verify KYC</button>
            </div>
          </div>
        </div>
      `;
    }
  } else if (state.selectedPayoutId) {
    const p = state.payouts.find((x) => x.id === state.selectedPayoutId);
    if (p) {
      const isFinalized = ['paid', 'rejected'].includes(String(p.status || '').toLowerCase());
      modalHtml = `
        <div class="modal-backdrop" id="modal-backdrop">
          <div class="modal-card" style="max-width:450px;">
            <div class="modal-header">
              <h3>Process Provider Payout</h3>
              <button class="btn btn-ghost btn-sm" id="close-modal">Close</button>
            </div>
            <p style="font-size:13px;margin-bottom:4px;"><strong>Provider:</strong> ${esc(p.providerName || getUserName(p.providerId))}</p>
            <p style="font-size:13px;margin-bottom:4px;"><strong>Amount:</strong> PKR ${esc(p.amount || 0)}</p>
            <p style="font-size:12.5px;margin-bottom:4px;"><strong>Method:</strong> ${esc(p.method || '-')}</p>
            <p style="font-size:12.5px;margin-bottom:12px;"><strong>Account:</strong> ${esc(p.accountTitle || '')} (${esc(p.accountNumber || '')})</p>
            <div class="field">
              <label>Transfer Reference ID (required for Paid)</label>
              <input class="input" id="payout-ref-input" ${isFinalized ? 'disabled' : ''} value="${esc(p.payoutRef || '')}" placeholder="e.g. JC-994421 or Bank TXN ID" />
            </div>
            <div class="field">
              <label>Admin Note / Rejection Reason (optional)</label>
              <input class="input" id="payout-note-input" ${isFinalized ? 'disabled' : ''} value="${esc(p.adminNote || '')}" placeholder="Reason if rejecting..." />
            </div>
            <div class="actions-row" style="justify-content:flex-end;margin-top:14px;">
              <button class="btn btn-outline btn-sm" id="close-modal-2">Cancel</button>
              ${isFinalized
                ? `<span class="badge badge-neutral">Finalized (${esc(p.status)})</span>`
                : `<button class="btn btn-danger btn-sm" id="confirm-reject-payout-btn">Reject</button>
                   <button class="btn btn-success btn-sm" id="confirm-pay-payout-btn">Mark Paid</button>`}
            </div>
          </div>
        </div>
      `;
    }
  } else if (state.confirmRejectId) {
    const s = state.services.find((x) => x.id === state.confirmRejectId);
    modalHtml = `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-card" style="max-width:440px;">
          <div class="modal-header">
            <h3>Reject Service</h3>
            <button class="btn btn-ghost btn-sm" id="close-modal">Cancel</button>
          </div>
          <p style="font-size:13px;color:var(--muted);margin-bottom:10px;">
            Provide a reason for rejecting <strong>${esc(s?.title || 'this service')}</strong> (the provider will see this):
          </p>
          <textarea class="input" id="reject-reason-input" rows="3" placeholder="e.g. Unclear image or missing pricing details..."></textarea>
          <div class="actions-row" style="justify-content:flex-end;margin-top:14px;">
            <button class="btn btn-outline btn-sm" id="close-modal-2">Cancel</button>
            <button class="btn btn-danger btn-sm" id="confirm-reject-btn">Reject Service</button>
          </div>
        </div>
      </div>
    `;
  } else if (state.confirmDeleteId) {
    const s = state.services.find((x) => x.id === state.confirmDeleteId);
    modalHtml = `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-card" style="max-width:400px;">
          <div class="modal-header">
            <h3>Confirm Delete</h3>
            <button class="btn btn-ghost btn-sm" id="close-modal">Cancel</button>
          </div>
          <p style="font-size:13.5px;color:var(--muted);margin-bottom:18px;">
            Delete <strong>${esc(s?.title || 'this service')}</strong> permanently? This cannot be undone.
          </p>
          <div class="actions-row" style="justify-content:flex-end;">
            <button class="btn btn-outline btn-sm" id="close-modal-2">Cancel</button>
            <button class="btn btn-danger btn-sm" id="confirm-delete-btn">Yes, Delete</button>
          </div>
        </div>
      </div>
    `;
  }

  const toastHtml = state.toasts.length
    ? `<div class="toast-wrap">${state.toasts
      .map((t) => `<div class="toast ${esc(t.type)}">${esc(t.message)}</div>`)
      .join('')}</div>`
    : '';

  return modalHtml + toastHtml;
}

function renderDashboard() {
  const pendingCount = state.services.filter(
    (s) => (s.approved_status || 'Pending').toLowerCase() === 'pending'
  ).length;
  const openComplaintsCount = state.complaints.filter(
    (c) => !['resolved', 'refunded'].includes((c.status || 'Open').toLowerCase())
  ).length;
  const pendingPayoutsCount = state.payouts.filter(
    (p) => (p.status || 'Pending').toLowerCase() === 'pending'
  ).length;
  const activeCategoriesCount = state.categories.filter((c) => c.isActive !== false).length;
  const activePromosCount = state.promos.filter((p) => p.isActive !== false).length;
  const unreadChats = state.chats.reduce(
    (sum, c) => sum + (c.unreadCount?.[state.user.uid] || 0),
    0
  );

  const navItems = [
    ['overview', 'Overview', ''],
    ['wallet', 'Admin Wallet', '10%'],
    ['payouts', 'Payouts', pendingPayoutsCount || ''],
    ['categories', 'Categories', activeCategoriesCount || ''],
    ['promos', 'Promo Codes', activePromosCount || ''],
    ['services', 'Services', pendingCount || ''],
    ['users', 'Users', state.users.length || ''],
    ['bookings', 'Bookings', state.bookings.length || ''],
    ['transactions', 'Transactions', ''],
    ['feedbacks', 'Feedbacks', ''],
    ['complaints', 'Complaints', openComplaintsCount || ''],
    ['chats', 'Admin Chat', unreadChats || ''],
    ['ops', 'Platform Ops', state.mobileConfig?.maintenanceMode ? '!' : ''],
  ];

  const titles = {
    overview: 'Admin Overview',
    wallet: 'Admin Default Wallet & 10% Commissions',
    payouts: 'Provider Payout Withdrawals',
    categories: 'Admin-Managed Service Categories',
    promos: 'Admin-Managed Promo Codes',
    services: 'Service Approvals & Listings',
    users: 'Users Directory',
    bookings: 'Bookings Management',
    transactions: 'Transaction History',
    feedbacks: 'Customer Feedbacks',
    complaints: 'Disputes & Complaints',
    chats: 'Support & Provider Inbox',
    ops: 'Platform Release & Infrastructure Ops',
  };

  let bodyHtml = '';
  if (state.loadingData) {
    bodyHtml = `
      <div class="skeleton-grid">
        <div class="skeleton-box"></div>
        <div class="skeleton-box"></div>
        <div class="skeleton-box"></div>
        <div class="skeleton-box"></div>
      </div>
      <div class="skeleton-box" style="height:240px;"></div>
    `;
  } else if (state.tab === 'overview') bodyHtml = renderOverview();
  else if (state.tab === 'wallet') bodyHtml = renderWalletTab();
  else if (state.tab === 'payouts') bodyHtml = renderPayoutsTab();
  else if (state.tab === 'categories') bodyHtml = renderCategoriesTab();
  else if (state.tab === 'promos') bodyHtml = renderPromosTab();
  else if (state.tab === 'services') bodyHtml = renderServicesTab();
  else if (state.tab === 'users') bodyHtml = renderUsersTab();
  else if (state.tab === 'bookings') bodyHtml = renderBookingsTab();
  else if (state.tab === 'transactions') bodyHtml = renderTransactionsTab();
  else if (state.tab === 'feedbacks') bodyHtml = renderFeedbacksTab();
  else if (state.tab === 'complaints') bodyHtml = renderComplaintsTab();
  else if (state.tab === 'chats') bodyHtml = renderChatsTab();
  else if (state.tab === 'ops') bodyHtml = renderPlatformOpsTab();

  root.innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="sidebar-brand">
          <h2>${tr('Elite Services Hub')}</h2>
          <span>${tr('Admin Control Panel')}</span>
        </div>
        <div class="nav-list">
          ${navItems
      .map(
        ([id, label, badge]) => `
            <button class="nav-item ${state.tab === id ? 'active' : ''}" data-tab="${id}">
              <span>${tr(label)}</span>
              ${badge !== '' ? `<span class="pill">${badge}</span>` : ''}
            </button>
          `
      )
      .join('')}
        </div>
        <button class="btn btn-sidebar-logout w-full" id="logout-btn">${tr('Logout')}</button>
      </aside>
      <div class="main">
        <header class="topbar">
          <h1>${tr(titles[state.tab])}</h1>
          <div class="topbar-actions" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <span class="live-pill" title="Real-time Firestore sync active"><span class="pulse-dot"></span>${tr('Live Sync')}</span>
            <span class="badge badge-neutral" title="Protects browser memory at high scale">Cap: ${state.dataLimit}/tab</span>
            <button class="btn btn-outline btn-sm" id="load-more-admin-data">+250 Rows</button>
            <button class="btn btn-outline btn-sm" id="toggle-admin-lang" title="Toggle English / Urdu">${state.lang === 'ur' ? 'EN' : 'اردو'}</button>
            <button class="btn btn-outline btn-sm" id="toggle-admin-theme" title="Toggle Dark/Light Theme">${state.theme === 'dark' ? '☀️ Light' : '🌙 Dark'}</button>
            <div class="admin-signed-in" style="font-size:12.5px;color:var(--muted);">
              Signed in as <strong>${esc(state.profile?.name || state.user.email)}</strong>
            </div>
          </div>
        </header>
        <main class="content">${bodyHtml}</main>
      </div>
    </div>
    ${renderModalsAndToasts()}
  `;

  document.getElementById('logout-btn').onclick = async () => {
    const uid = state.user?.uid;
    if (uid) {
      await setDoc(
        doc(db, 'public_profiles', uid),
        { isOnline: false, lastSeen: serverTimestamp() },
        { merge: true }
      ).catch(() => { });
    }
    await signOut(auth);
  };

  const loadMoreAdminBtn = document.getElementById('load-more-admin-data');
  if (loadMoreAdminBtn) {
    loadMoreAdminBtn.onclick = () => {
      state.dataLimit = Math.min((state.dataLimit || 250) + 250, 2000);
      subscribeAll();
      showToast(`Query cap expanded to ${state.dataLimit} records per tab.`);
    };
  }

  const toggleLangBtn = document.getElementById('toggle-admin-lang');
  if (toggleLangBtn) {
    toggleLangBtn.onclick = () => {
      applyLanguage(state.lang === 'ur' ? 'en' : 'ur');
      render();
    };
  }

  const toggleThemeBtn = document.getElementById('toggle-admin-theme');
  if (toggleThemeBtn) {
    toggleThemeBtn.onclick = () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
      render();
    };
  }

  document.querySelectorAll('[data-tab]').forEach((el) => {
    el.onclick = () => {
      state.tab = el.dataset.tab;
      state.search = '';
      render();
    };
  });

  document.querySelectorAll('[data-goto-tab]').forEach((el) => {
    el.onclick = () => {
      state.tab = el.dataset.gotoTab;
      state.search = '';
      render();
    };
  });

  document.querySelectorAll('[data-service-filter]').forEach((el) => {
    el.onclick = () => {
      state.serviceFilter = el.dataset.serviceFilter;
      render();
    };
  });

  document.querySelectorAll('[data-user-filter]').forEach((el) => {
    el.onclick = () => {
      state.userRoleFilter = el.dataset.userFilter;
      render();
    };
  });

  document.querySelectorAll('[data-booking-filter]').forEach((el) => {
    el.onclick = () => {
      state.bookingFilter = el.dataset.bookingFilter;
      render();
    };
  });

  document.querySelectorAll('[data-tx-filter]').forEach((el) => {
    el.onclick = () => {
      state.txFilter = el.dataset.txFilter;
      render();
    };
  });

  document.querySelectorAll('[data-feedback-filter]').forEach((el) => {
    el.onclick = () => {
      state.feedbackFilter = el.dataset.feedbackFilter;
      render();
    };
  });

  document.querySelectorAll('[data-complaint-filter]').forEach((el) => {
    el.onclick = () => {
      state.complaintFilter = el.dataset.complaintFilter;
      render();
    };
  });

  document.querySelectorAll('[data-payout-filter]').forEach((el) => {
    el.onclick = () => {
      state.payoutFilter = el.dataset.payoutFilter;
      render();
    };
  });

  const searchInput = document.getElementById('search-input');
  if (searchInput) {
    searchInput.oninput = (e) => {
      state.search = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const again = document.getElementById('search-input');
      if (again) {
        again.focus();
        again.setSelectionRange(pos, pos);
      }
    };
  }

  document.querySelectorAll('[data-approve]').forEach((el) => {
    el.onclick = () => updateServiceStatus(el.dataset.approve, 'Approved', true);
  });

  document.querySelectorAll('[data-reject]').forEach((el) => {
    el.onclick = () => {
      state.selectedServiceId = null;
      state.confirmRejectId = el.dataset.reject;
      render();
    };
  });

  document.querySelectorAll('[data-toggle-active]').forEach((el) => {
    el.onclick = () => {
      const next = el.dataset.currentActive !== '1';
      updateServiceStatus(el.dataset.toggleActive, next ? 'Approved' : 'Inactive', next);
    };
  });

  document.querySelectorAll('[data-view-service]').forEach((el) => {
    el.onclick = () => {
      state.selectedServiceId = el.dataset.viewService;
      render();
    };
  });

  document.querySelectorAll('[data-delete-service]').forEach((el) => {
    el.onclick = () => {
      state.confirmDeleteId = el.dataset.deleteService;
      render();
    };
  });

  const closeModal = () => {
    state.selectedServiceId = null;
    state.selectedComplaintId = null;
    state.selectedKycUserId = null;
    state.selectedPayoutId = null;
    state.confirmDeleteId = null;
    state.confirmRejectId = null;
    render();
  };
  const closeBtn = document.getElementById('close-modal');
  if (closeBtn) closeBtn.onclick = closeModal;
  const closeBtn2 = document.getElementById('close-modal-2');
  if (closeBtn2) closeBtn2.onclick = closeModal;
  const backdrop = document.getElementById('modal-backdrop');
  if (backdrop) {
    backdrop.onclick = (e) => {
      if (e.target === backdrop) closeModal();
    };
  }
  const confirmRejectBtn = document.getElementById('confirm-reject-btn');
  if (confirmRejectBtn) {
    confirmRejectBtn.onclick = () => {
      const reason = document.getElementById('reject-reason-input')?.value.trim() || '';
      updateServiceStatus(state.confirmRejectId, 'Rejected', false, reason);
    };
  }
  const confirmReviewComplaintBtn = document.getElementById('confirm-review-complaint-btn');
  if (confirmReviewComplaintBtn) {
    confirmReviewComplaintBtn.onclick = () => {
      const reply = document.getElementById('complaint-response-input')?.value.trim() || 'Under Admin review.';
      resolveComplaint(state.selectedComplaintId, 'In Review', reply, false);
    };
  }
  const confirmResolveComplaintBtn = document.getElementById('confirm-resolve-complaint-btn');
  if (confirmResolveComplaintBtn) {
    confirmResolveComplaintBtn.onclick = () => {
      const reply = document.getElementById('complaint-response-input')?.value.trim() || '';
      resolveComplaint(state.selectedComplaintId, 'Resolved', reply, false);
    };
  }
  const confirmRefundComplaintBtn = document.getElementById('confirm-refund-complaint-btn');
  if (confirmRefundComplaintBtn) {
    confirmRefundComplaintBtn.onclick = () => {
      const reply = document.getElementById('complaint-response-input')?.value.trim() || '';
      resolveComplaint(state.selectedComplaintId, 'Refunded', reply, true);
    };
  }
  const confirmVerifyKycBtn = document.getElementById('confirm-verify-kyc-btn');
  if (confirmVerifyKycBtn) {
    confirmVerifyKycBtn.onclick = () => updateProviderKyc(state.selectedKycUserId, 'Verified');
  }
  const confirmRejectKycBtn = document.getElementById('confirm-reject-kyc-btn');
  if (confirmRejectKycBtn) {
    confirmRejectKycBtn.onclick = () => updateProviderKyc(state.selectedKycUserId, 'Rejected');
  }
  document.querySelectorAll('[data-review-kyc]').forEach((el) => {
    el.onclick = () => {
      state.selectedKycUserId = el.dataset.reviewKyc;
      render();
    };
  });
  const confirmPayPayoutBtn = document.getElementById('confirm-pay-payout-btn');
  if (confirmPayPayoutBtn) {
    confirmPayPayoutBtn.onclick = () => {
      const ref = document.getElementById('payout-ref-input')?.value.trim() || '';
      const note = document.getElementById('payout-note-input')?.value.trim() || '';
      processPayout(state.selectedPayoutId, 'Paid', ref, note);
    };
  }
  const confirmRejectPayoutBtn = document.getElementById('confirm-reject-payout-btn');
  if (confirmRejectPayoutBtn) {
    confirmRejectPayoutBtn.onclick = () => {
      const note = document.getElementById('payout-note-input')?.value.trim() || 'Rejected by Admin';
      processPayout(state.selectedPayoutId, 'Rejected', '', note);
    };
  }
  document.querySelectorAll('[data-process-payout]').forEach((el) => {
    el.onclick = () => {
      state.selectedPayoutId = el.dataset.processPayout;
      render();
    };
  });

  const catForm = document.getElementById('category-form');
  if (catForm) {
    catForm.onsubmit = async (e) => {
      e.preventDefault();
      const name = document.getElementById('cat-name-input')?.value || '';
      const desc = document.getElementById('cat-desc-input')?.value || '';
      await createCategory(name, desc);
    };
  }
  const seedCatsBtn = document.getElementById('seed-categories-btn');
  if (seedCatsBtn) seedCatsBtn.onclick = seedDefaultCategories;
  document.querySelectorAll('[data-toggle-category]').forEach((el) => {
    el.onclick = () =>
      toggleCategoryActive(el.dataset.toggleCategory, el.dataset.nextCatActive === '1');
  });
  document.querySelectorAll('[data-delete-category]').forEach((el) => {
    el.onclick = () => deleteCategory(el.dataset.deleteCategory);
  });

  const promoForm = document.getElementById('promo-form');
  if (promoForm) {
    promoForm.onsubmit = async (e) => {
      e.preventDefault();
      await createPromoCode({
        code: document.getElementById('promo-code-input')?.value || '',
        discountType: document.getElementById('promo-type-input')?.value || 'percent',
        discountValue: document.getElementById('promo-value-input')?.value || '0',
        description: document.getElementById('promo-desc-input')?.value || '',
        firstOrderOnly: document.getElementById('promo-first-only-input')?.checked || false,
      });
    };
  }
  const seedPromosBtn = document.getElementById('seed-promos-btn');
  if (seedPromosBtn) seedPromosBtn.onclick = seedDefaultPromos;
  document.querySelectorAll('[data-toggle-promo]').forEach((el) => {
    el.onclick = () =>
      togglePromoActive(el.dataset.togglePromo, el.dataset.nextPromoActive === '1');
  });
  document.querySelectorAll('[data-delete-promo]').forEach((el) => {
    el.onclick = () => deletePromoCode(el.dataset.deletePromo);
  });

  const opsForm = document.getElementById('platform-ops-form');
  if (opsForm) {
    opsForm.onsubmit = async (e) => {
      e.preventDefault();
      await saveMobileAppConfig({
        minVersion: document.getElementById('ops-min-version')?.value || '1.0.0',
        latestVersion: document.getElementById('ops-latest-version')?.value || '1.0.0',
        forceUpdate: document.getElementById('ops-force-update')?.checked || false,
        maintenanceMode: document.getElementById('ops-maintenance')?.checked || false,
        maintenanceMessage: document.getElementById('ops-message')?.value || '',
        paymentMode: document.getElementById('ops-payment-mode')?.value || 'sandbox',
        mediaStorageMode: document.getElementById('ops-media-mode')?.value || 'firestore_base64',
      });
    };
  }
  const confirmDeleteBtn = document.getElementById('confirm-delete-btn');
  if (confirmDeleteBtn) {
    confirmDeleteBtn.onclick = () => removeService(state.confirmDeleteId);
  }

  document.querySelectorAll('[data-view-complaint]').forEach((el) => {
    el.onclick = () => {
      state.selectedComplaintId = el.dataset.viewComplaint;
      render();
    };
  });

  document.querySelectorAll('[data-delete-feedback]').forEach((el) => {
    el.onclick = () => removeFeedback(el.dataset.deleteFeedback);
  });

  document.querySelectorAll('[data-toggle-suspend]').forEach((el) => {
    el.onclick = () =>
      toggleUserSuspension(el.dataset.toggleSuspend, el.dataset.nextSuspended === '1');
  });

  const exportServicesBtn = document.getElementById('export-services-csv');
  if (exportServicesBtn) {
    exportServicesBtn.onclick = () => {
      downloadCsv(
        'services.csv',
        ['ID', 'Title', 'Category', 'Provider', 'Location', 'Price', 'Status', 'Active', 'Featured'],
        state.services.map((s) => [
          s.id,
          s.title || '',
          s.category_id || '',
          getUserName(s.provider_id || s.providerId),
          s.location || '',
          s.price || '0',
          s.approved_status || 'Pending',
          s.is_active ? 'Yes' : 'No',
          isBoostActive(s) ? 'Yes' : (s.is_featured ? 'Expired' : 'No'),
        ])
      );
    };
  }

  const exportBookingsBtn = document.getElementById('export-bookings-csv');
  if (exportBookingsBtn) {
    exportBookingsBtn.onclick = () => {
      downloadCsv(
        'bookings.csv',
        ['ID', 'Service', 'Customer', 'Provider', 'Scheduled', 'Price', 'Status'],
        state.bookings.map((b) => [
          b.id,
          b.title || '',
          getUserName(b.userId),
          getUserName(b.providerId),
          b.scheduledDate ? `${b.scheduledDate} ${b.scheduledTime || ''}` : '-',
          b.price || '0',
          b.bookingStatus || 'Pending',
        ])
      );
    };
  }

  const exportTxBtn = document.getElementById('export-transactions-csv');
  if (exportTxBtn) {
    exportTxBtn.onclick = () => {
      downloadCsv(
        'transactions.csv',
        ['ID', 'Title', 'User', 'Gross Amount', 'Admin 10% Fee', 'Provider 90% Share', 'Status', 'Date'],
        state.transactions.map((t) => {
          const titleLower = String(t.title || '').toLowerCase();
          const isBoost = titleLower.startsWith('ad boost');
          const isTip = !isBoost && (t.isTip === true || Number(t.commissionRate) === 0 || titleLower.includes('tip'));
          const isRefund = String(t.status || '').trim().toLowerCase() === 'refunded';
          const gross = Number(t.grossAmount ?? extractNumericPrice(t.amount));
          const fee = isBoost
            ? gross
            : ((isTip || isRefund) ? 0 : Number(t.platformFee ?? (gross * 0.1).toFixed(2)));
          const net = isBoost
            ? 0
            : (isTip ? gross : (isRefund ? 0 : Number(t.providerEarning ?? (gross - fee).toFixed(2))));
          return [
            t.id,
            t.title || '',
            getUserName(t.userId),
            t.amount || '0',
            fee.toFixed(0),
            isBoost ? '0' : net.toFixed(0),
            t.status || 'Completed',
            formatDate(t.timestamp),
          ];
        })
      );
    };
  }

  const walletForm = document.getElementById('wallet-form');
  if (walletForm) {
    walletForm.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await setDoc(
          doc(db, 'platform_wallet', 'default'),
          {
            accountTitle: document.getElementById('wallet-title')?.value.trim() || '',
            bankName: document.getElementById('wallet-bank')?.value.trim() || '',
            accountNumber: document.getElementById('wallet-number')?.value.trim() || '',
            commissionRate: 0.1,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        showToast('Default Admin wallet account saved.');
      } catch (err) {
        showToast(err.message || 'Failed to update Admin wallet settings.', 'error');
      }
    };
  }

  document.querySelectorAll('[data-booking-status]').forEach((el) => {
    el.onchange = (e) => updateBookingStatus(el.dataset.bookingStatus, e.target.value);
  });

  document.querySelectorAll('[data-user-role]').forEach((el) => {
    el.onchange = async (e) => {
      const nextRole = e.target.value;
      const uid = el.dataset.userRole;
      try {
        await updateDoc(doc(db, 'users', uid), {
          role: nextRole,
        });
        await setDoc(
          doc(db, 'public_profiles', uid),
          { uid, role: nextRole },
          { merge: true }
        ).catch(() => { });
        await sendAdminNotification(
          uid,
          'Account Role Updated',
          `Your account role has been changed to ${nextRole} by Admin.`,
          'account_status',
          {}
        );
        showToast(`User role updated to ${nextRole}.`);
      } catch (err) {
        showToast(err.message || 'Failed to update user role.', 'error');
      }
    };
  });

  document.querySelectorAll('[data-open-chat]').forEach((el) => {
    el.onclick = () => openChat(el.dataset.openChat);
  });

  const chatForm = document.getElementById('chat-form');
  if (chatForm) {
    chatForm.onsubmit = async (e) => {
      e.preventDefault();
      const input = document.getElementById('chat-input');
      const submitBtn = chatForm.querySelector('button[type="submit"]');
      if (!input || (submitBtn && submitBtn.disabled)) return;
      const txt = input.value;
      if (!txt.trim()) return;
      if (submitBtn) submitBtn.disabled = true;
      try {
        const sent = await sendChatMessage(txt);
        if (sent) input.value = '';
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    };
  }

  animateKpiCounters();
}

let lastCounterAnimSignature = '';
function animateKpiCounters() {
  if (typeof requestAnimationFrame !== 'function') return;
  const nodes = Array.from(document.querySelectorAll('[data-countup]'));
  if (nodes.length === 0) return;
  const sig = `${state.tab}:${nodes.map((n) => n.dataset.countup).join(',')}`;
  if (sig === lastCounterAnimSignature) return;
  lastCounterAnimSignature = sig;

  nodes.forEach((el) => {
    const target = Number(el.dataset.countup || 0);
    const prefix = el.dataset.prefix || '';
    if (!Number.isFinite(target) || target <= 0) return;
    const start = performance.now();
    const duration = 420;
    const tick = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = `${prefix}${Math.round(target * eased).toLocaleString()}`;
      if (progress < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

let _lastRenderContext = '';
function render() {
  const ctxKey = `${Boolean(state.user && state.profile)}|${state.tab}|${state.activeChatId || ''}|${state.selectedPayoutId || ''}|${state.selectedComplaintId || ''}|${state.confirmRejectId || ''}`;
  const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
  const activeId = activeEl && activeEl.id && root.contains(activeEl) ? activeEl.id : '';
  const isTextInput = Boolean(
    activeEl &&
    (activeEl.tagName === 'TEXTAREA' ||
      (activeEl.tagName === 'INPUT' &&
        !['checkbox', 'radio', 'button', 'submit', 'file'].includes(String(activeEl.type || 'text').toLowerCase())))
  );
  const savedSelStart = isTextInput ? activeEl.selectionStart : null;
  const savedSelEnd = isTextInput ? activeEl.selectionEnd : null;
  const savedFields = {};
  if (typeof root?.querySelectorAll === 'function') {
    root.querySelectorAll('input[id], textarea[id], select[id]').forEach((el) => {
      const t = String(el.type || 'text').toLowerCase();
      if (t === 'file' || t === 'button' || t === 'submit') return;
      savedFields[el.id] = (t === 'checkbox' || t === 'radio')
        ? { checked: el.checked }
        : { value: el.value };
    });
  }

  if (!state.user || !state.profile) {
    renderAuth();
  } else {
    renderDashboard();
  }

  if (ctxKey === _lastRenderContext) {
    Object.entries(savedFields).forEach(([id, snapVal]) => {
      const nextEl = document.getElementById(id);
      if (!nextEl) return;
      if ('checked' in snapVal) {
        nextEl.checked = snapVal.checked;
      } else if (nextEl.value !== snapVal.value) {
        nextEl.value = snapVal.value;
      }
    });
    if (activeId) {
      const nextEl = document.getElementById(activeId);
      if (nextEl) {
        try {
          nextEl.focus({ preventScroll: true });
          if (savedSelStart !== null && typeof nextEl.setSelectionRange === 'function') {
            nextEl.setSelectionRange(savedSelStart, savedSelEnd ?? savedSelStart);
          }
        } catch (_) { }
      }
    }
  }
  _lastRenderContext = ctxKey;
}

onAuthStateChanged(auth, async (user) => {
  clearSubscriptions();
  if (state.profileUnsub) {
    state.profileUnsub();
    state.profileUnsub = null;
  }
  if (!user) {
    state.user = null;
    state.profile = null;
    render();
    return;
  }

  let initialSubscribed = false;
  state.profileUnsub = onSnapshot(
    doc(db, 'users', user.uid),
    async (snap) => {
      const data = snap.exists() ? snap.data() : null;
      if (data?.isSuspended) {
        clearSubscriptions();
        await signOut(auth);
        state.user = null;
        state.profile = null;
        state.authError = 'This Admin account has been suspended.';
        render();
        return;
      }

      const role = String(data?.role || '').trim().toLowerCase();
      if (role !== 'admin') {
        clearSubscriptions();
        await signOut(auth);
        state.user = null;
        state.profile = null;
        state.authError = 'Access denied: Only Admin accounts can sign in here.';
        render();
        return;
      }

      state.user = user;
      state.profile = data;
      state.authError = '';
      setDoc(
        doc(db, 'public_profiles', user.uid),
        {
          uid: user.uid,
          name: data?.name || 'Admin',
          role: data?.role || 'Admin',
          isOnline: true,
          lastSeen: serverTimestamp(),
        },
        { merge: true }
      ).catch(() => { });
      if (!initialSubscribed) {
        initialSubscribed = true;
        subscribeAll();
      }
      render();
    },
    async (err) => {
      state.authError = err.message || 'Unable to verify Admin account.';
      clearSubscriptions();
      await signOut(auth);
    }
  );
});

render();
