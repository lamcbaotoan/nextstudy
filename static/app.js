// Azota Study — Operational Ad-Free Exam & Review Platform

const state = {
  user: null,
  darkMode: localStorage.getItem('azt_dark') === '1',
  view: 'landing', // landing | login | register | forgot | teacher | student | exam_lobby | exam_room | result
  teacherTab: 'exams', // exams | create | bank | classes | analytics
  studentTab: 'exams', // exams | classes | history
  searchQuery: '',
  classes: [],
  exams: [],
  bankQuestions: [],
  myAttempts: [],
  regStep: 1,
  regBirthYear: '',
  regRole: 'student',
  showLoginPass: false,
  showRegPass: false,
  editor: null,
  editorMode: 'card', // card | code | settings
  editorCodeText: '',
  shareExamMeta: null,
  lobbyMode: 'exam', // exam | practice
  activeSession: null,
  activeTimer: null,
  secondsLeft: 0,
  practiceIdx: 0,
  practiceViewMode: 'single', // single | all
  practiceFeedbackMap: {},
  tabGraceTimer: null,
  tabPauseForUpload: false,
  analyticsData: null,
  resultData: null,
};

if (state.darkMode) document.documentElement.classList.add('dark');

// ---------- Utilities ----------
function azotaLogo(white = false) {
  const textCol = white ? 'text-white' : 'text-[#004AAD] dark:text-blue-400';
  const fillCol = white ? '#FFFFFF' : '#004AAD';
  const accentCol = white ? '#93C5FD' : '#3B82F6';
  return `
    <div class="flex items-center gap-2 select-none">
      <svg width="32" height="32" viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M20 4L35 32H25.5L20 21.5L14.5 32H5L20 4Z" fill="${fillCol}"/>
        <path d="M20 14L27 28H13L20 14Z" fill="${accentCol}"/>
      </svg>
      <span class="font-bold text-xl tracking-tight ${textCol}">Next<span class="text-xs font-semibold ml-0.5 opacity-80">Study</span></span>
    </div>
  `;
}

function toast(msg, type = 'info') {
  const c = document.getElementById('toast-container');
  const colors = {
    info: 'bg-[#2B3BA6] text-white',
    success: 'bg-emerald-600 text-white',
    error: 'bg-red-600 text-white',
    warn: 'bg-amber-500 text-white',
  };
  const el = document.createElement('div');
  el.className = `px-4 py-2.5 rounded-xl shadow-lg text-sm font-semibold ${colors[type] || colors.info}`;
  el.textContent = msg;
  c.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    ...opts,
    headers: {
      ...(opts.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) {
    let err = 'Có lỗi xảy ra';
    try {
      const data = await res.json();
      err = data.detail || JSON.stringify(data);
    } catch {}
    throw new Error(err);
  }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return res.json();
  return res;
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderRichText(str) {
  if (!str) return '';
  const imgPlaceholders = [];
  const withPlaceholders = String(str).replace(/<img\s+src="((?:\/uploads\/|https?:\/\/)[^"]+)"[^>]*>/g, (m, src) => {
    const idx = imgPlaceholders.length;
    imgPlaceholders.push(`<img src="${src}" class="max-h-64 rounded-lg my-2 border dark:border-slate-700" alt="Hình minh họa" />`);
    return `__IMG_PH_${idx}__`;
  });
  let escaped = escapeHtml(withPlaceholders).replace(/\n/g, '<br/>');
  imgPlaceholders.forEach((tag, idx) => {
    escaped = escaped.replace(`__IMG_PH_${idx}__`, tag);
  });
  return escaped;
}

function renderMath() {
  if (window.renderMathInElement) {
    renderMathInElement(document.getElementById('app'), {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
        { left: '\\(', right: '\\)', display: false },
        { left: '\\[', right: '\\]', display: true },
      ],
      throwOnError: false,
    });
  }
}

function toggleDarkMode() {
  state.darkMode = !state.darkMode;
  localStorage.setItem('azt_dark', state.darkMode ? '1' : '0');
  document.documentElement.classList.toggle('dark', state.darkMode);
  if (state.user) {
    api('/api/auth/preferences', { method: 'PATCH', body: JSON.stringify({ dark_mode: state.darkMode }) }).catch(() => {});
  }
  render();
}

function openModal(html) {
  document.getElementById('modal-content').innerHTML = html;
  document.getElementById('modal-backdrop').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('modal-backdrop').classList.add('hidden');
}
document.getElementById('modal-backdrop').addEventListener('click', (e) => {
  if (e.target.id === 'modal-backdrop') closeModal();
});

// ---------- Init & Routing ----------
async function init() {
  try {
    const res = await api('/api/auth/me');
    state.user = res.user;
    if (res.user.dark_mode) {
      state.darkMode = true;
      document.documentElement.classList.add('dark');
    }
  } catch {
    state.user = null;
  }

  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (code) {
    await openShareCode(code);
    return;
  }

  if (state.user) {
    await goHome();
  } else {
    state.view = 'landing';
    render();
  }
}

async function goHome() {
  if (!state.user) {
    state.view = 'landing';
    render();
    return;
  }
  if (state.user.role === 'teacher') {
    state.view = 'teacher';
    await loadTeacherData();
  } else {
    state.view = 'student';
    await loadStudentData();
  }
  render();
}

async function loadTeacherData() {
  const [ex, cl, bk] = await Promise.all([api('/api/exams'), api('/api/classes'), api('/api/bank')]);
  state.exams = ex.exams;
  state.classes = cl.classes;
  state.bankQuestions = bk.questions;
}

async function loadStudentData() {
  const [ex, cl, at] = await Promise.all([api('/api/exams'), api('/api/classes'), api('/api/my-attempts')]);
  state.exams = ex.exams;
  state.classes = cl.classes;
  state.myAttempts = at.attempts;
}

// ---------- Landing Page (Azota.vn Style) ----------
function renderLanding() {
  return `
    <header class="bg-white dark:bg-slate-800 shadow-sm sticky top-0 z-30 border-b border-slate-100 dark:border-slate-700">
      <div class="max-w-7xl mx-auto px-4 sm:px-6 h-20 flex items-center justify-between">
        <div class="cursor-pointer" onclick="state.view='landing'; render()">${azotaLogo(false)}</div>
        <nav class="hidden md:flex items-center gap-8 text-sm font-bold text-slate-700 dark:text-slate-200">
          <a href="#features" class="hover:text-[#004AAD] transition">Tính năng</a>
          <button onclick="state.view='register'; state.regStep=1; render()" class="hover:text-[#004AAD] transition">Tạo tài khoản</button>
        </nav>
        <div class="flex items-center gap-3">
          <button onclick="toggleDarkMode()" class="p-2 rounded-full border border-slate-200 dark:border-slate-700 text-sm hover:bg-slate-100 dark:hover:bg-slate-700" title="Chế độ tối">
            ${state.darkMode ? '☀️' : '🌙'}
          </button>
          <button onclick="state.view='login'; render()" class="px-6 py-2.5 rounded-full bg-[#004AAD] hover:bg-[#1E40AF] text-white text-xs font-bold uppercase tracking-wider shadow">
            ĐĂNG NHẬP
          </button>
        </div>
      </div>
    </header>

    <main class="flex-1 bg-white dark:bg-slate-900">
      <section class="max-w-7xl mx-auto px-4 sm:px-6 py-12 md:py-20 grid lg:grid-cols-2 gap-12 items-center">
        <div class="space-y-6">
          <div class="flex flex-wrap gap-2">
            <span class="px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-900/30 text-[#004AAD] dark:text-blue-300 text-xs font-bold border border-blue-100 dark:border-blue-800">
              ✨ Miễn phí 100%
            </span>
            <span class="px-3 py-1 rounded-full bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold border border-emerald-100 dark:border-emerald-800">
              🚫 Không quảng cáo
            </span>
          </div>

          <h1 class="text-3xl sm:text-4xl lg:text-[42px] font-bold leading-tight text-slate-900 dark:text-white">
            <span class="relative inline-block">
              Nền Tảng Kiểm Tra
              <svg class="w-full h-3 -mt-1 text-[#22C55E]" viewBox="0 0 220 12" fill="none" preserveAspectRatio="none">
                <path d="M2 9C45 2 110 2 218 8" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
              </svg>
            </span>
            Đánh Giá &amp; Ôn Tập Toàn Diện
          </h1>

          <p class="text-base font-semibold text-[#004AAD] dark:text-blue-400">
            Tạo đề thi trong 1 giây, hỗ trợ luyện tập tự học &amp; chấm điểm tự động lưu trữ lâu dài.
          </p>

          <div id="features" class="space-y-4 pt-1">
            <div class="flex items-start gap-3.5">
              <div class="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-[#004AAD] dark:text-blue-300 flex items-center justify-center shrink-0 font-bold">📄</div>
              <div>
                <div class="font-bold text-sm">Bóc đề Word (.docx) &amp; Text chuẩn Azota</div>
                <div class="text-xs text-slate-500 dark:text-slate-400">Hỗ trợ đủ 5 dạng câu hỏi (gồm Đúng/Sai THPT 2025), công thức Toán LaTeX và hình ảnh.</div>
              </div>
            </div>
            <div class="flex items-start gap-3.5">
              <div class="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-[#004AAD] dark:text-blue-300 flex items-center justify-center shrink-0 font-bold">🎯</div>
              <div>
                <div class="font-bold text-sm">2 Chế độ: Thi thử &amp; Luyện tập từng câu</div>
                <div class="text-xs text-slate-500 dark:text-slate-400">Thi thử tính giờ có giám sát chuyển tab, hoặc luyện tập xem ngay đáp án và lời giải chi tiết.</div>
              </div>
            </div>
            <div class="flex items-start gap-3.5">
              <div class="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-[#004AAD] dark:text-blue-300 flex items-center justify-center shrink-0 font-bold">📊</div>
              <div>
                <div class="font-bold text-sm">Thống kê phổ điểm &amp; Chia sẻ Link / QR</div>
                <div class="text-xs text-slate-500 dark:text-slate-400">Lưu trữ toàn bộ lịch sử làm bài, xuất bảng điểm Excel (.xlsx) và đề thi Word (.docx).</div>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap gap-3 pt-2">
            <button onclick="state.view='login'; render()" class="px-8 py-3.5 rounded-full bg-[#004AAD] hover:bg-[#1E40AF] text-white text-sm font-bold uppercase tracking-wide shadow-lg transition">
              ĐĂNG NHẬP
            </button>
            <button onclick="state.view='register'; state.regStep=1; render()" class="px-8 py-3.5 rounded-full border-2 border-[#004AAD] text-[#004AAD] dark:text-blue-400 dark:border-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/20 text-sm font-bold uppercase tracking-wide transition">
              ĐĂNG KÝ
            </button>
            <button onclick="openJoinByLinkModal()" class="px-6 py-3.5 rounded-full bg-emerald-50 dark:bg-emerald-900/30 border border-emerald-200 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 text-sm font-bold transition">
              🔗 Dán Link / Mã đề
            </button>
            <button onclick="openGuestCreator()" class="px-6 py-3.5 rounded-full bg-amber-50 dark:bg-amber-900/30 border border-amber-200 dark:border-amber-700 text-amber-800 dark:text-amber-300 hover:bg-amber-100 text-sm font-bold transition">
              ⚡ Tạo đề &amp; Ôn tập tạm thời
            </button>
          </div>
        </div>

        <!-- Right Visual Mockup (Pure Azota Dashboard Preview) -->
        <div class="relative hidden lg:block">
          <div class="rounded-3xl bg-[#F3F5F9] dark:bg-slate-800 p-6 border border-slate-200 dark:border-slate-700 shadow-xl">
            <div class="bg-white dark:bg-slate-900 rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-700 flex h-[380px]">
              <div class="w-14 bg-[#2B3BA6] p-3 flex flex-col items-center gap-4 text-white/80">
                <div class="w-7 h-7 rounded-full bg-white/20 flex items-center justify-center font-bold text-xs text-white">A</div>
                <div class="w-8 h-8 rounded-lg bg-white text-[#2B3BA6] flex items-center justify-center text-sm font-bold">📝</div>
                <div class="text-sm">🏫</div>
                <div class="text-sm">🏦</div>
                <div class="text-sm">📊</div>
              </div>
              <div class="flex-1 p-5 space-y-4 bg-[#F4F6FA] dark:bg-slate-900">
                <div class="flex justify-between items-center">
                  <div class="font-bold text-sm">Quản lý Đề thi &amp; Ôn tập</div>
                  <span class="px-3 py-1 rounded-full bg-[#2B3BA6] text-white text-[11px] font-bold">+ Tạo đề thi</span>
                </div>
                <div class="grid grid-cols-3 gap-3">
                  <div class="bg-white dark:bg-slate-800 p-3 rounded-xl border border-slate-100 dark:border-slate-700">
                    <div class="text-[11px] text-slate-400">Ngân hàng</div>
                    <div class="font-bold text-lg text-[#2B3BA6] dark:text-blue-400">5 Dạng</div>
                  </div>
                  <div class="bg-white dark:bg-slate-800 p-3 rounded-xl border border-slate-100 dark:border-slate-700">
                    <div class="text-[11px] text-slate-400">Chấm điểm</div>
                    <div class="font-bold text-lg text-emerald-600">Tự động</div>
                  </div>
                  <div class="bg-white dark:bg-slate-800 p-3 rounded-xl border border-slate-100 dark:border-slate-700">
                    <div class="text-[11px] text-slate-400">Lưu trữ</div>
                    <div class="font-bold text-lg text-slate-700 dark:text-slate-200">SQLite</div>
                  </div>
                </div>
                <div class="bg-white dark:bg-slate-800 rounded-xl p-4 border border-slate-100 dark:border-slate-700 space-y-2.5">
                  <div class="flex justify-between text-xs font-bold">
                    <span>Cấu trúc đề THPT 2025</span>
                    <span class="text-emerald-600">• Đã xuất bản</span>
                  </div>
                  <div class="h-2 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden">
                    <div class="h-full w-4/5 bg-[#2B3BA6] rounded-full"></div>
                  </div>
                  <div class="text-[11px] text-slate-500">Hỗ trợ bóc đề Word, LaTeX, đảo đề và chia sẻ link trực tiếp cho học sinh.</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>
  `;
}

// ---------- Auth Header & Centered Card (Azota Auth Style) ----------
function renderAuthHeader() {
  return `
    <header class="h-[60px] px-4 sm:px-8 flex items-center justify-between">
      <div class="cursor-pointer" onclick="state.view='landing'; render()">${azotaLogo(false)}</div>
      <button onclick="toggleDarkMode()" class="px-3 py-1.5 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold shadow-sm flex items-center gap-1.5">
        ${state.darkMode ? '☀️ Chế độ sáng' : '🌙 Chế độ tối'}
      </button>
    </header>
  `;
}

function renderLogin() {
  return `
    <div class="min-h-screen flex flex-col bg-[#F3F5F9] dark:bg-slate-900">
      ${renderAuthHeader()}
      <div class="flex-1 flex items-center justify-center p-4">
        <div class="bg-white dark:bg-slate-800 p-8 rounded-2xl shadow-auth w-full max-w-[460px] space-y-5 border border-slate-100 dark:border-slate-700">
          <h1 class="text-2xl font-bold text-center text-slate-900 dark:text-white">Đăng nhập</h1>
          <form onsubmit="handleLogin(event)" class="space-y-4">
            <div class="relative">
              <span class="absolute left-3.5 top-3 text-slate-400">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/></svg>
              </span>
              <input id="login-ident" type="text" required placeholder="Nhập số điện thoại, email hoặc username" class="w-full h-11 pl-11 pr-3 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:border-[#2B3BA6]" />
            </div>
            <div class="relative">
              <span class="absolute left-3.5 top-3 text-slate-400">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg>
              </span>
              <input id="login-pass" type="${state.showLoginPass ? 'text' : 'password'}" required placeholder="Mật khẩu" class="w-full h-11 pl-11 pr-10 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:border-[#2B3BA6]" />
              <button type="button" onclick="state.showLoginPass=!state.showLoginPass; render()" class="absolute right-3 top-3 text-slate-400 text-xs font-semibold">${state.showLoginPass ? 'Ẩn' : 'Hiện'}</button>
            </div>
            <div class="flex justify-end text-xs">
              <button type="button" onclick="state.view='forgot'; render()" class="text-[#2B3BA6] dark:text-blue-400 font-semibold hover:underline">Quên mật khẩu?</button>
            </div>
            <button type="submit" class="w-full h-11 rounded-xl bg-[#2B3BA6] hover:bg-[#22307A] text-white font-bold text-sm transition shadow">Đăng nhập</button>
          </form>
          <div class="text-center text-xs text-slate-500 pt-2">
            Bạn chưa có tài khoản? <button onclick="state.view='register'; state.regStep=1; render()" class="text-[#2B3BA6] dark:text-blue-400 font-bold hover:underline">Tạo một tài khoản mới</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderRegister() {
  const years = [];
  for (let y = 2021; y >= 1926; y--) years.push(y);
  const currentYear = new Date().getFullYear();
  const age = state.regBirthYear ? currentYear - Number(state.regBirthYear) : 0;
  const under16 = state.regBirthYear && age < 16;

  return `
    <div class="min-h-screen flex flex-col bg-[#F3F5F9] dark:bg-slate-900">
      ${renderAuthHeader()}
      <div class="flex-1 flex items-center justify-center p-4">
        <div class="bg-white dark:bg-slate-800 p-8 rounded-2xl shadow-auth w-full max-w-[460px] space-y-5 border border-slate-100 dark:border-slate-700">
          ${
            state.regStep === 1
              ? `
            <div class="text-xs font-bold text-[#2B3BA6] dark:text-blue-400">Bước 1/2</div>
            <h1 class="text-2xl font-bold text-slate-900 dark:text-white">Bạn sinh năm nào?</h1>
            <select id="reg-year" class="w-full h-11 px-3 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:border-[#2B3BA6]">
              <option value="">Chọn năm sinh</option>
              ${years.map((y) => `<option value="${y}" ${String(y) === String(state.regBirthYear) ? 'selected' : ''}>${y}</option>`).join('')}
            </select>
            <button onclick="nextRegisterStep()" class="w-full h-11 rounded-xl bg-[#2B3BA6] hover:bg-[#22307A] text-white font-bold text-sm transition">Tiếp tục</button>
            <div class="text-center text-xs text-slate-500">Bạn đã có tài khoản? <button onclick="state.view='login'; render()" class="text-[#2B3BA6] dark:text-blue-400 font-bold hover:underline">Đăng nhập</button></div>
          `
              : `
            <div class="flex items-center justify-between text-xs">
              <span class="px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-700 font-semibold">Năm sinh: ${state.regBirthYear} · ${age} tuổi</span>
              <button onclick="state.regStep=1; render()" class="text-[#2B3BA6] dark:text-blue-400 font-bold hover:underline">Đổi</button>
            </div>
            <h1 class="text-xl font-bold text-slate-900 dark:text-white">Bạn là ai?</h1>
            <div class="grid ${under16 ? 'grid-cols-1' : 'grid-cols-2'} gap-2.5">
              <button type="button" onclick="state.regRole='student'; render()" class="p-3.5 rounded-xl border-2 text-left transition ${state.regRole === 'student' ? 'border-[#2B3BA6] bg-blue-50/70 dark:bg-blue-900/20' : 'border-slate-200 dark:border-slate-700'}">
                <div class="font-bold text-sm">🎓 Tôi là học sinh</div>
                <div class="text-[11px] text-slate-500 mt-0.5">Làm bài, thi và xem kết quả</div>
              </button>
              ${
                !under16
                  ? `
                <button type="button" onclick="state.regRole='teacher'; render()" class="p-3.5 rounded-xl border-2 text-left transition ${state.regRole === 'teacher' ? 'border-[#2B3BA6] bg-blue-50/70 dark:bg-blue-900/20' : 'border-slate-200 dark:border-slate-700'}">
                  <div class="font-bold text-sm">👨‍🏫 Tôi là giáo viên</div>
                  <div class="text-[11px] text-slate-500 mt-0.5">Tạo đề, giao bài và chấm điểm</div>
                </button>
              `
                  : ''
              }
            </div>
            ${
              under16
                ? `<div class="p-3.5 rounded-xl bg-[#FFF3E0] dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-300 leading-relaxed">
                    Bạn dưới 16 tuổi nên cần cha mẹ hoặc người giám hộ xác nhận. Trong lúc chờ, bạn vẫn làm bài, thi và xem kết quả bình thường.
                  </div>`
                : ''
            }
            <form onsubmit="handleRegister(event)" class="space-y-3">
              <input id="reg-fullname" type="text" required placeholder="Họ tên" class="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:border-[#2B3BA6]" />
              <input id="reg-ident" type="text" required placeholder="Nhập số điện thoại hoặc email" class="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:border-[#2B3BA6]" />
              <div class="relative">
                <input id="reg-pass" type="${state.showRegPass ? 'text' : 'password'}" required placeholder="Mật khẩu (tối thiểu 4 ký tự)" class="w-full h-11 px-3.5 pr-12 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:border-[#2B3BA6]" />
                <button type="button" onclick="state.showRegPass=!state.showRegPass; render()" class="absolute right-3 top-3 text-slate-400 text-xs font-semibold">${state.showRegPass ? 'Ẩn' : 'Hiện'}</button>
              </div>
              ${
                under16
                  ? `<input id="reg-parent" type="email" required placeholder="Email của cha mẹ / người giám hộ" class="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm focus:outline-none focus:border-[#2B3BA6]" />`
                  : ''
              }
              <p class="text-[11px] text-slate-500">Bằng cách ấn vào nút "Đăng ký", tôi đồng ý với Điều khoản sử dụng của nền tảng.</p>
              <button type="submit" class="w-full h-11 rounded-xl bg-[#2B3BA6] hover:bg-[#22307A] text-white font-bold text-sm transition shadow">Đăng ký</button>
            </form>
          `
          }
        </div>
      </div>
    </div>
  `;
}

function renderForgot() {
  return `
    <div class="min-h-screen flex flex-col bg-[#F3F5F9] dark:bg-slate-900">
      ${renderAuthHeader()}
      <div class="flex-1 flex items-center justify-center p-4">
        <div class="bg-white dark:bg-slate-800 p-8 rounded-2xl shadow-auth w-full max-w-[460px] space-y-4 border border-slate-100 dark:border-slate-700">
          <h1 class="text-xl font-bold text-center">Quên mật khẩu</h1>
          <form onsubmit="handleForgot(event)" class="space-y-3">
            <input id="fg-ident" type="text" required placeholder="Email, số điện thoại hoặc username" class="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm" />
            <input id="fg-pass" type="password" required placeholder="Mật khẩu mới" class="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm" />
            <input id="fg-code" type="text" placeholder="Mã QR khôi phục (tùy chọn, vd: AZT-QR-...)" class="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm" />
            <button type="submit" class="w-full h-11 rounded-xl bg-[#2B3BA6] hover:bg-[#22307A] text-white font-bold text-sm">Tiếp tục</button>
          </form>
          <button onclick="state.view='login'; render()" class="w-full text-center text-xs font-bold text-[#2B3BA6] dark:text-blue-400 hover:underline">Quay lại đăng nhập</button>
        </div>
      </div>
    </div>
  `;
}

// ---------- Auth Handlers ----------
async function handleLogin(e) {
  e.preventDefault();
  try {
    const res = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: document.getElementById('login-ident').value,
        password: document.getElementById('login-pass').value,
      }),
    });
    state.user = res.user;
    toast(`Xin chào ${res.user.fullname}!`, 'success');
    await goHome();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function nextRegisterStep() {
  const y = document.getElementById('reg-year').value;
  if (!y) return toast('Vui lòng chọn năm sinh', 'error');
  state.regBirthYear = Number(y);
  const age = new Date().getFullYear() - state.regBirthYear;
  if (age < 16) state.regRole = 'student';
  state.regStep = 2;
  render();
}

async function handleRegister(e) {
  e.preventDefault();
  const payload = {
    birth_year: Number(state.regBirthYear),
    role: state.regRole,
    fullname: document.getElementById('reg-fullname').value,
    identifier: document.getElementById('reg-ident').value,
    password: document.getElementById('reg-pass').value,
    parent_email: document.getElementById('reg-parent')?.value || null,
  };
  try {
    const res = await api('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) });
    state.user = res.user;
    toast(res.parent_notice || 'Đăng ký thành công!', 'success');
    await goHome();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function handleForgot(e) {
  e.preventDefault();
  try {
    const res = await api('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({
        identifier: document.getElementById('fg-ident').value,
        new_password: document.getElementById('fg-pass').value,
        recovery_code: document.getElementById('fg-code').value || null,
      }),
    });
    toast(res.message, 'success');
    state.view = 'login';
    render();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function switchUserRole() {
  if (state.isSwitchingRole) return;
  const now = Date.now();
  const waitMs = 3000 - (now - (state.lastRoleSwitchAt || 0));
  if (waitMs > 0) {
    return toast(`Vui lòng đợi ${Math.ceil(waitMs / 1000)} giây trước khi chuyển vai trò tiếp.`, 'warn');
  }
  state.isSwitchingRole = true;
  render();
  try {
    await new Promise((r) => setTimeout(r, 600));
    const res = await api('/api/auth/switch-role', { method: 'POST' });
    state.user = res.user;
    state.editor = null;
    state.analyticsData = null;
    state.lastRoleSwitchAt = Date.now();
    toast(`Đã chuyển sang giao diện ${res.user.role === 'teacher' ? 'Giáo viên' : 'Học sinh'}!`, 'success');
    await goHome();
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    state.isSwitchingRole = false;
    render();
  }
}

async function handleLogout() {
  await api('/api/auth/logout', { method: 'POST' });
  state.user = null;
  state.view = 'landing';
  render();
}

// ---------- Azota Workspace Shell (Left Blue Rail + Workspace) ----------
function renderWorkspaceShell(navItems, activeId, onSwitchFnName, bodyHtml) {
  const initials = (state.user?.fullname || 'A').trim().split(/\s+/).slice(-1)[0][0].toUpperCase();
  return `
    <div class="h-screen overflow-hidden flex bg-[#2B3BA6] dark:bg-slate-950">
      <!-- Left Blue Icon Rail (Pinned) -->
      <aside class="w-[72px] shrink-0 h-screen flex flex-col items-center py-4 text-white select-none">
        <button onclick="openAccountModal()" class="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center font-bold text-lg mb-6 cursor-pointer transition" title="Xem chi tiết tài khoản">${initials}</button>
        <nav class="flex-1 w-full space-y-1.5">
          ${navItems
            .map(
              (item) => `
            <button onclick="${onSwitchFnName}('${item.id}')" class="w-full py-2.5 px-1 flex flex-col items-center gap-1 text-[10px] font-bold transition ${
                activeId === item.id ? 'rail-item-active' : 'text-white/80 hover:text-white hover:bg-white/10'
              }">
              <span class="text-lg leading-none">${item.icon}</span>
              <span class="leading-tight text-center">${item.shortLabel}</span>
            </button>
          `
            )
            .join('')}
        </nav>
        <button onclick="toggleDarkMode()" class="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-base" title="Đổi giao diện Sáng/Tối">
          ${state.darkMode ? '☀️' : '🌙'}
        </button>
      </aside>

      <!-- Main Nested Workspace -->
      <div class="flex-1 h-screen bg-[#F4F6FA] dark:bg-slate-900 rounded-l-[24px] flex flex-col min-w-0 overflow-hidden">
        <!-- Top Workspace Bar (Pinned) -->
        <header class="h-14 shrink-0 px-6 bg-white/90 dark:bg-slate-800/90 backdrop-blur border-b border-slate-200/80 dark:border-slate-700 flex items-center justify-between gap-4">
          <div class="flex items-center gap-3 flex-1 max-w-md">
            <div class="relative w-full">
              <span class="absolute left-3.5 top-2.5 text-slate-400 text-sm">🔍</span>
              <input value="${escapeHtml(state.searchQuery)}" oninput="state.searchQuery=this.value; render()" placeholder="Tra cứu đề thi theo tên hoặc mã..." class="w-full h-9 pl-9 pr-4 rounded-full border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-900 text-xs focus:outline-none focus:border-[#2B3BA6]" />
            </div>
          </div>
          <div class="flex items-center gap-2.5">
            <button onclick="openJoinByLinkModal()" class="px-3 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:opacity-90 transition" title="Dán link hoặc mã đề để vào làm bài nhanh">
              🔗 Dán Link / Mã
            </button>
            <div class="relative">
              <button onclick="document.getElementById('user-role-menu').classList.toggle('hidden')" class="flex items-center gap-2 px-3 py-1 rounded-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-[#2B3BA6] transition cursor-pointer" title="Chuyển tài khoản / Đăng xuất">
                <div class="w-7 h-7 rounded-full bg-[#2B3BA6] text-white text-xs font-bold flex items-center justify-center">${initials}</div>
                <div class="hidden sm:block text-left leading-tight">
                  <div class="text-xs font-bold">${escapeHtml(state.user.fullname)}</div>
                  <div class="text-[10px] text-slate-400">${state.user.role === 'teacher' ? 'Giáo viên' : 'Học sinh'} ▾</div>
                </div>
              </button>
              <div id="user-role-menu" class="hidden absolute right-0 mt-1.5 w-52 bg-white dark:bg-slate-800 rounded-xl shadow-xl border dark:border-slate-700 py-1.5 z-40 text-xs">
                <button ${state.isSwitchingRole ? 'disabled' : ''} onclick="document.getElementById('user-role-menu').classList.add('hidden'); switchUserRole()" class="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-700 font-bold text-[#2B3BA6] dark:text-blue-400 disabled:opacity-50">
                  ${state.isSwitchingRole ? '⏳ Đang chuyển...' : `🔄 ${state.user.role === 'teacher' ? 'Chuyển sang Học sinh' : 'Chuyển về Giáo viên'}`}
                </button>
                <button onclick="document.getElementById('user-role-menu').classList.add('hidden'); openAccountModal()" class="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-700 font-semibold">👤 Chi tiết tài khoản</button>
                <div class="my-1 border-t dark:border-slate-700"></div>
                <button onclick="document.getElementById('user-role-menu').classList.add('hidden'); handleLogout()" class="w-full text-left px-3.5 py-2 hover:bg-red-50 dark:hover:bg-red-900/20 text-red-600 font-semibold">🚪 Đăng xuất</button>
              </div>
            </div>
          </div>
        </header>

        <main class="flex-1 p-6 overflow-y-auto">
          ${bodyHtml}
        </main>
      </div>
    </div>
  `;
}

async function openAccountModal() {
  const u = state.user;
  let studentsHtml = '';
  if (u.role === 'teacher') {
    try {
      const res = await api('/api/auth/teacher/students');
      const list = res.students || [];
      studentsHtml = `
        <div class="pt-4 border-t dark:border-slate-700 space-y-2">
          <h4 class="font-bold text-sm">👥 Quản lý tài khoản Học sinh (${list.length})</h4>
          <div class="max-h-44 overflow-y-auto space-y-1.5 text-xs">
            ${
              list.length
                ? list
                    .map(
                      (s) => `
                  <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border dark:border-slate-700">
                    <div>
                      <div class="font-bold">${escapeHtml(s.fullname)}</div>
                      <div class="text-slate-400">TK: ${escapeHtml(s.username || s.identifier)}</div>
                    </div>
                    <button onclick="teacherResetStudentPw(${s.id}, '${escapeHtml(s.fullname)}')" class="px-3 py-1 rounded-full bg-amber-100 text-amber-800 font-bold">Đặt lại MK</button>
                  </div>
                `
                    )
                    .join('')
                : '<p class="text-slate-400">Chưa có học sinh nào trong các lớp của bạn.</p>'
            }
          </div>
        </div>
      `;
    } catch {}
  }

  openModal(`
    <div class="space-y-5">
      <div class="flex justify-between items-center border-b dark:border-slate-700 pb-3">
        <div>
          <h3 class="font-bold text-lg">Chi tiết &amp; Quản lý tài khoản</h3>
          <p class="text-xs text-slate-500">ID: #${u.id} · Vai trò: <b>${u.role === 'teacher' ? 'Giáo viên' : 'Học sinh'}</b> · Ngày tạo: ${escapeHtml(u.created_at || '-')}</p>
        </div>
        <button onclick="closeModal()" class="px-3 py-1 rounded-full bg-slate-100 dark:bg-slate-700 text-xs font-bold">Đóng</button>
      </div>

      <div class="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800 flex items-center justify-between text-xs">
        <div>
          <div class="font-bold text-[#2B3BA6] dark:text-blue-300">🔑 Mã khôi phục QR (dùng khi quên mật khẩu)</div>
          <div class="font-mono font-bold text-sm mt-0.5">${escapeHtml(u.recovery_code || 'N/A')}</div>
        </div>
        <button onclick="navigator.clipboard.writeText('${escapeHtml(u.recovery_code || '')}'); toast('Đã copy mã khôi phục!', 'success')" class="px-3 py-1.5 rounded-full bg-white dark:bg-slate-800 border font-bold">Copy</button>
      </div>

      <form onsubmit="saveAccountProfile(event)" class="space-y-3 text-sm">
        <h4 class="font-bold text-sm">Thông tin cá nhân</h4>
        <div class="grid sm:grid-cols-2 gap-3">
          <div>
            <label class="text-xs font-semibold text-slate-500">Tài khoản đăng nhập</label>
            <input disabled value="${escapeHtml(u.username || u.identifier)}" class="mt-1 w-full px-3 py-2 rounded-xl border bg-slate-100 dark:bg-slate-900 dark:border-slate-700 text-slate-500 text-xs" />
          </div>
          <div>
            <label class="text-xs font-semibold text-slate-500">Năm sinh</label>
            <input disabled value="${escapeHtml(u.birth_year || 'Chưa cập nhật')}" class="mt-1 w-full px-3 py-2 rounded-xl border bg-slate-100 dark:bg-slate-900 dark:border-slate-700 text-slate-500 text-xs" />
          </div>
          <div>
            <label class="text-xs font-semibold">Họ và tên *</label>
            <input id="acc-fullname" required value="${escapeHtml(u.fullname)}" class="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600 text-xs" />
          </div>
          <div>
            <label class="text-xs font-semibold">Email</label>
            <input id="acc-email" type="email" value="${escapeHtml(u.email || '')}" class="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600 text-xs" />
          </div>
          <div>
            <label class="text-xs font-semibold">Số điện thoại</label>
            <input id="acc-phone" value="${escapeHtml(u.phone || '')}" class="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600 text-xs" />
          </div>
          <div>
            <label class="text-xs font-semibold">Email phụ huynh (nếu có)</label>
            <input id="acc-parent" type="email" value="${escapeHtml(u.parent_email || '')}" class="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600 text-xs" />
          </div>
        </div>
        <button type="submit" class="px-5 py-2 rounded-full bg-[#2B3BA6] text-white text-xs font-bold">💾 Lưu thông tin</button>
      </form>

      <form onsubmit="saveNewPassword(event)" class="pt-4 border-t dark:border-slate-700 space-y-3 text-sm">
        <h4 class="font-bold text-sm">🔒 Đổi mật khẩu</h4>
        <div class="grid sm:grid-cols-2 gap-3">
          <input id="acc-old-pw" type="password" required placeholder="Mật khẩu hiện tại" class="px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600 text-xs" />
          <input id="acc-new-pw" type="password" required minlength="4" placeholder="Mật khẩu mới (>= 4 ký tự)" class="px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600 text-xs" />
        </div>
        <button type="submit" class="px-5 py-2 rounded-full bg-slate-800 dark:bg-slate-700 text-white text-xs font-bold">Cập nhật mật khẩu</button>
      </form>

      ${studentsHtml}
    </div>
  `);
}

async function saveAccountProfile(e) {
  e.preventDefault();
  try {
    const res = await api('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        fullname: document.getElementById('acc-fullname').value,
        email: document.getElementById('acc-email').value,
        phone: document.getElementById('acc-phone').value,
        parent_email: document.getElementById('acc-parent').value,
      }),
    });
    state.user = res.user;
    toast('Đã cập nhật thông tin tài khoản!', 'success');
    render();
    await openAccountModal();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function saveNewPassword(e) {
  e.preventDefault();
  try {
    await api('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({
        old_password: document.getElementById('acc-old-pw').value,
        new_password: document.getElementById('acc-new-pw').value,
      }),
    });
    toast('Đổi mật khẩu thành công!', 'success');
    document.getElementById('acc-old-pw').value = '';
    document.getElementById('acc-new-pw').value = '';
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function teacherResetStudentPw(sid, name) {
  const pw = prompt(`Nhập mật khẩu mới cho học sinh "${name}" (tối thiểu 4 ký tự):`, '123456');
  if (!pw) return;
  try {
    await api('/api/auth/teacher/reset-student-password', {
      method: 'POST',
      body: JSON.stringify({ student_id: sid, new_password: pw }),
    });
    toast(`Đã đặt lại mật khẩu cho ${name}!`, 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ---------- Teacher Dashboard ----------
function renderTeacher() {
  const nav = [
    { id: 'exams', icon: '📝', shortLabel: 'Đề thi' },
    { id: 'create', icon: '➕', shortLabel: 'Tạo đề' },
  ];
  if (state.teacherTab === 'bank' || state.teacherTab === 'classes') state.teacherTab = 'exams';
  if (state.analyticsData) nav.push({ id: 'analytics', icon: '📊', shortLabel: 'Thống kê' });

  let body = '';
  if (state.teacherTab === 'exams') body = renderTeacherExams();
  else if (state.teacherTab === 'create') body = renderExamCreator();
  else if (state.teacherTab === 'bank') body = renderQuestionBank();
  else if (state.teacherTab === 'classes') body = renderTeacherClasses();
  else if (state.teacherTab === 'analytics') body = renderTeacherAnalytics();

  return renderWorkspaceShell(nav, state.teacherTab, 'switchTeacherTab', body);
}

function switchTeacherTab(tab) {
  state.teacherTab = tab;
  if (tab === 'create' && !state.editor) initBlankEditor();
  render();
}

function renderTeacherExams() {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = state.exams.filter(
    (ex) => !q || ex.title.toLowerCase().includes(q) || ex.share_code.toLowerCase().includes(q) || (ex.subject || '').toLowerCase().includes(q)
  );

  return `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="text-xl font-bold">Đề thi <span class="text-sm font-semibold text-slate-400">· ${filtered.length} đề</span></h1>
        </div>
        <div class="flex gap-2">
          <button onclick="initBlankEditor(); switchTeacherTab('create')" class="px-5 py-2.5 rounded-full bg-[#2B3BA6] hover:bg-[#22307A] text-white text-xs font-bold shadow">
            + Tạo đề thi
          </button>
        </div>
      </div>

      ${
        !filtered.length
          ? `<div class="bg-white dark:bg-slate-800 p-12 rounded-2xl text-center border border-slate-200/80 dark:border-slate-700">
              <div class="text-4xl mb-3">📝</div>
              <p class="font-bold text-base mb-1">Chưa có đề thi nào</p>
              <p class="text-xs text-slate-500 mb-4">Tải file Word (.docx) hoặc dán văn bản để bóc đề nhanh chuẩn Azota.</p>
              <button onclick="initBlankEditor(); switchTeacherTab('create')" class="px-5 py-2.5 rounded-full bg-[#2B3BA6] text-white text-xs font-bold">+ Tạo đề thi đầu tiên</button>
            </div>`
          : `<div class="bg-white dark:bg-slate-800 rounded-2xl border border-slate-200/80 dark:border-slate-700 overflow-x-auto shadow-sm">
              <table class="w-full text-sm text-left">
                <thead class="text-xs text-slate-500 bg-slate-50/70 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th class="py-3.5 px-4">Tên đề thi</th>
                    <th class="py-3.5 px-3">Chế độ</th>
                    <th class="py-3.5 px-3">Mã chia sẻ</th>
                    <th class="py-3.5 px-3">Đã nộp</th>
                    <th class="py-3.5 px-3">Trạng thái</th>
                    <th class="py-3.5 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 dark:divide-slate-700/60">
                  ${filtered
                    .map(
                      (ex) => `
                    <tr class="hover:bg-slate-50/60 dark:hover:bg-slate-700/20">
                      <td class="py-3.5 px-4">
                        <div class="font-bold text-slate-800 dark:text-slate-100">${escapeHtml(ex.title)}</div>
                        <div class="text-xs text-slate-400">${escapeHtml(ex.subject || 'Chung')} · ${ex.question_count} câu · ${
                        ex.duration_minutes > 0 ? ex.duration_minutes + ' phút' : 'Tự do'
                      }</div>
                      </td>
                      <td class="py-3.5 px-3">
                        <span class="px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          ex.exam_kind === 'practice'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300'
                            : 'bg-blue-50 text-[#2B3BA6] dark:bg-blue-900/30 dark:text-blue-300'
                        }">${ex.exam_kind === 'practice' ? 'Luyện tập' : 'Kiểm tra'}</span>
                      </td>
                      <td class="py-3.5 px-3 font-mono text-xs font-bold">${ex.share_code}</td>
                      <td class="py-3.5 px-3 font-bold">${ex.attempt_count}</td>
                      <td class="py-3.5 px-3 text-xs font-semibold text-emerald-600">• Đã xuất bản</td>
                      <td class="py-3.5 px-4 text-right space-x-1 whitespace-nowrap">
                        <button onclick="copyShareLink('${ex.share_code}')" class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-xs font-semibold hover:text-[#2B3BA6]">Link</button>
                        <button onclick="showQrModal('${ex.share_code}', '${escapeHtml(ex.title)}')" class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-xs font-semibold">QR</button>
                        <button onclick="openExamAnalytics(${ex.id})" class="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-900/30 text-[#2B3BA6] dark:text-blue-300 text-xs font-bold">Thống kê</button>
                        <button onclick="editExam(${ex.id})" class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-xs font-semibold">Sửa</button>
                        <button onclick="window.open('/api/exams/${ex.id}/export-docx')" class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-xs font-semibold">Word</button>
                        <button onclick="deleteExam(${ex.id})" class="px-2 py-1 rounded-lg text-red-500 hover:bg-red-50 text-xs">🗑️</button>
                      </td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </div>
  `;
}

function copyShareLink(code) {
  const url = `${window.location.origin}/?code=${code}`;
  navigator.clipboard.writeText(url);
  toast(`Đã copy link đề: ${url}`, 'success');
}

function showQrModal(code, title) {
  const url = `${window.location.origin}/?code=${code}`;
  openModal(`
    <div class="text-center space-y-4">
      <h3 class="font-bold text-lg">${title}</h3>
      <p class="text-xs text-slate-500">Quét mã QR hoặc gửi link dưới đây cho học sinh / bạn bè:</p>
      <div id="qr-box" class="flex justify-center p-4 bg-white rounded-xl inline-block mx-auto border"></div>
      <div class="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 text-xs font-mono break-all">${url}</div>
      <div class="flex justify-center gap-2">
        <button onclick="copyShareLink('${code}')" class="px-5 py-2 rounded-full bg-[#2B3BA6] text-white text-xs font-bold">Copy Link</button>
        <button onclick="closeModal()" class="px-5 py-2 rounded-full bg-slate-200 dark:bg-slate-700 text-xs font-bold">Đóng</button>
      </div>
    </div>
  `);
  new QRCode(document.getElementById('qr-box'), { text: url, width: 180, height: 180 });
}

// ---------- Exam Creator & Parser ----------
function initBlankEditor() {
  state.editorMode = 'card';
  state.editorCodeText = '';
  state.editor = {
    id: null,
    title: 'Đề thi mới',
    subject: 'Toán',
    grade: '12',
    purpose: 'Ôn tập',
    exam_kind: 'exam',
    duration_minutes: 45,
    open_at: '',
    close_at: '',
    access_type: 'public',
    assigned_class_ids: [],
    max_attempts: 0,
    password: '',
    computer_lab_mode: false,
    anti_cheat_tab: true,
    block_copy_paste: false,
    shuffle_questions: false,
    shuffle_options: false,
    shuffle_groups: false,
    sub_exam_count: 0,
    hide_group_titles: false,
    show_score_mode: 'after_submit',
    show_answer_mode: 'after_submit',
    show_answer_min_score: 5.0,
    hide_wrong_answers: false,
    tf_scoring: [10, 25, 50, 100],
    groups: [],
    questions: [],
  };
}

function questionsToAzotaCode(ed) {
  const lines = [];
  let lastGrpIdx = null;
  (ed.questions || []).forEach((q, idx) => {
    if (q.group_index !== null && q.group_index !== undefined && q.group_index !== lastGrpIdx) {
      const grp = ed.groups?.[q.group_index];
      if (grp?.title) lines.push(grp.title);
      lastGrpIdx = q.group_index;
    }
    lines.push(`Câu ${idx + 1}: ${q.prompt || ''}`);
    if (q.q_type === 'single_choice' || q.q_type === 'multi_choice') {
      (q.options || []).forEach((opt, oi) => {
        const isRight = q.q_type === 'single_choice' ? Number(q.answer) === oi : Array.isArray(q.answer) && q.answer.includes(oi);
        lines.push(`${isRight ? '*' : ''}${String.fromCharCode(65 + oi)}. ${opt}`);
      });
    } else if (q.q_type === 'true_false') {
      const tf = q.answer || {};
      (q.options || []).forEach((opt, oi) => {
        lines.push(`${tf[String(oi)] ? '*' : ''}${String.fromCharCode(97 + oi)}) ${opt}`);
      });
    } else if (q.q_type === 'short_answer') {
      const sa = Array.isArray(q.answer) ? q.answer.join(' | ') : q.answer || '';
      if (sa) lines.push(`Đáp án: ${sa}`);
    }
    if (q.explanation) {
      lines.push('Lời giải');
      lines.push(q.explanation);
    }
    lines.push('');
  });
  return lines.join('\n').trim();
}

function switchEditorMode(mode) {
  if (mode === 'code' && state.editorMode !== 'code') {
    state.editorCodeText = questionsToAzotaCode(state.editor);
  }
  state.editorMode = mode;
  render();
}

function renderExamCreator() {
  const ed = state.editor;
  const topBar = `
    <div class="bg-white dark:bg-slate-800 px-4 py-2.5 rounded-2xl border border-slate-200/80 dark:border-slate-700 flex flex-wrap items-center justify-between gap-3 shadow-sm mb-4">
      <div class="flex items-center gap-2 flex-1 min-w-[220px]">
        <button onclick="state.editor=null; if(state.view==='guest_editor'){state.view='landing'; render();} else {switchTeacherTab('exams');}" class="w-8 h-8 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 flex items-center justify-center font-bold">←</button>
        <input value="${escapeHtml(ed.title)}" oninput="state.editor.title=this.value" placeholder="Đặt tên đề thi..." class="font-bold text-sm bg-transparent border-b border-transparent focus:border-[#2B3BA6] focus:outline-none px-1 py-0.5 flex-1 max-w-md" />
        <label class="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-xs font-bold cursor-pointer hover:text-[#2B3BA6]">
          + Chèn file (.docx/.txt)
          <input id="editor-quick-file" type="file" accept=".docx,.txt,.tex,.md" class="hidden" onchange="uploadFileIntoEditor(this)" />
        </label>
        <button onclick="openFormulaModal()" class="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-xs font-bold hover:text-[#2B3BA6]">∑ Công thức</button>
        <button onclick="openAiPromptModal()" class="px-3 py-1.5 rounded-lg bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300 text-xs font-bold hover:opacity-90" title="Lấy Prompt gửi ChatGPT / Gemini để chuyển PDF/ảnh thành đề chuẩn">🤖 Prompt AI</button>
        <div class="relative">
          <button onclick="document.getElementById('editor-tools-menu').classList.toggle('hidden')" class="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-700 text-xs font-bold hover:text-[#2B3BA6]">🔧 Công cụ ▾</button>
          <div id="editor-tools-menu" class="hidden absolute left-0 mt-1 w-60 bg-white dark:bg-slate-800 rounded-xl shadow-xl border dark:border-slate-700 py-1.5 z-30 text-xs">
            <button onclick="document.getElementById('editor-tools-menu').classList.add('hidden'); runExamValidation(true)" class="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-700 font-semibold">🔍 Kiểm tra lỗi đề</button>
            <button onclick="document.getElementById('editor-tools-menu').classList.add('hidden'); autoFormatExamContent()" class="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-700 font-semibold">✨ Tự động định dạng nội dung</button>
            <button onclick="document.getElementById('editor-tools-menu').classList.add('hidden'); autoFixQuestionOrder()" class="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-700 font-semibold">🔢 Tự động sửa lỗi STT câu</button>
            <button onclick="document.getElementById('editor-tools-menu').classList.add('hidden'); applyChemistryFormat()" class="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-700 font-semibold">🧪 Bật công thức hóa học (H₂SO₄)</button>
            <button onclick="document.getElementById('editor-tools-menu').classList.add('hidden'); downloadExamAsTxt()" class="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-700 font-semibold">💾 Lưu về máy (.txt)</button>
            <button onclick="document.getElementById('editor-tools-menu').classList.add('hidden'); showShortcutsModal()" class="w-full text-left px-3.5 py-2 hover:bg-slate-100 dark:hover:bg-slate-700 font-semibold">⌨️ Phím tắt soạn đề</button>
          </div>
        </div>
      </div>
      <div class="flex items-center gap-2">
        <div class="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 p-1 text-xs font-bold">
          <button onclick="switchEditorMode('card')" class="px-3 py-1.5 rounded-lg transition ${state.editorMode === 'card' ? 'bg-white dark:bg-slate-700 text-[#2B3BA6] dark:text-white shadow-sm' : 'text-slate-500'}">▤ Thẻ</button>
          <button onclick="switchEditorMode('code')" class="px-3 py-1.5 rounded-lg transition ${state.editorMode === 'code' ? 'bg-white dark:bg-slate-700 text-[#2B3BA6] dark:text-white shadow-sm' : 'text-slate-500'}">&lt;&gt; Mã</button>
        </div>
        <button onclick="if(confirm('Xác nhận hủy nội dung đang soạn thảo?')){state.editor=null; if(state.view==='guest_editor'){state.view='landing'; render();} else {switchTeacherTab('exams');}}" class="px-4 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-xs font-bold">Hủy</button>
        ${
          state.editorMode === 'settings'
            ? ed.is_guest_temp
              ? `<button onclick="startGuestEditorSession(state.editor.exam_kind)" class="px-5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow">🚀 Làm bài ngay (Không lưu)</button>`
              : `<button onclick="saveExam()" class="px-5 py-1.5 rounded-xl bg-[#2B3BA6] hover:bg-[#22307A] text-white text-xs font-bold shadow">💾 Xuất bản đề</button>`
            : `<button onclick="if(!state.editor.questions.length){toast('Vui lòng thêm hoặc bóc ít nhất 1 câu hỏi','error');return;} state.editorMode='settings'; render()" class="px-5 py-1.5 rounded-xl bg-[#2B3BA6] hover:bg-[#22307A] text-white text-xs font-bold shadow">Tiếp tục →</button>`
        }
      </div>
    </div>
  `;

  if (state.editorMode === 'settings') {
    return `${topBar}${renderExamSettingsStep(ed)}`;
  }

  if (state.editorMode === 'code') {
    const lineCount = Math.max(15, (state.editorCodeText || '').split('\n').length);
    const numsHtml = Array.from({ length: lineCount }, (_, i) => `<div>${i + 1}</div>`).join('');
    return `
      ${topBar}
      <div class="grid lg:grid-cols-2 gap-4 h-[calc(100vh-195px)]">
        <!-- Left Live Preview -->
        <div class="bg-white dark:bg-slate-800 rounded-2xl border dark:border-slate-700 flex flex-col overflow-hidden">
          <div class="p-3 border-b dark:border-slate-700 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-900/50">
            <div class="flex gap-2">
              <button onclick="openDividePointsModal()" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border dark:border-slate-600 text-xs font-bold">⊞ Chia điểm</button>
              <button onclick="openExamInfoModal()" class="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-800 border dark:border-slate-600 text-xs font-bold">ⓘ Thông tin đề</button>
            </div>
            <div class="flex items-center gap-1.5 text-xs">
              <span class="text-slate-400">Đi đến câu</span>
              <input id="jump-q-num" type="number" min="1" max="${ed.questions.length || 1}" value="1" class="w-14 px-2 py-1 rounded-lg border dark:bg-slate-900 dark:border-slate-600 text-center" />
              <button onclick="jumpToEditorCard(document.getElementById('jump-q-num').value - 1)" class="px-2.5 py-1 rounded-lg bg-slate-200 dark:bg-slate-700 font-bold">Đến</button>
            </div>
          </div>
          <div class="flex-1 overflow-y-auto p-4 space-y-3">
            ${
              ed.questions.length
                ? ed.questions.map((q, idx) => renderEditorQuestionCard(q, idx)).join('')
                : '<p class="text-center text-sm text-slate-400 py-12">Nhập nội dung hoặc chọn Mẫu bên phải để xem trước trực tiếp.</p>'
            }
          </div>
        </div>

        <!-- Right Code Editor -->
        <div class="bg-white dark:bg-slate-800 rounded-2xl border dark:border-slate-700 flex flex-col overflow-hidden">
          <div class="px-3 py-2 border-b dark:border-slate-700 flex items-center justify-between bg-slate-50/70 dark:bg-slate-900/50 text-xs">
            <span class="font-bold text-slate-500">Trình soạn mã chuẩn Azota</span>
            <button onclick="parseFromCodeEditor()" class="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold">⚡ Cập nhật sang Thẻ</button>
          </div>
          <div class="flex-1 flex overflow-hidden font-mono text-xs">
            <div class="w-10 py-3 px-2 text-right text-slate-400 bg-slate-50 dark:bg-slate-900/70 select-none overflow-hidden leading-5">${numsHtml}</div>
            <textarea id="azota-code-textarea" oninput="state.editorCodeText=this.value" class="flex-1 p-3 bg-white dark:bg-slate-900 focus:outline-none resize-none leading-5">${escapeHtml(state.editorCodeText)}</textarea>
          </div>
          <div class="px-3 py-2 border-t dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 text-[11px] flex flex-wrap items-center gap-2">
            <span class="text-slate-400 font-bold">Nội dung mẫu:</span>
            <button onclick="loadSampleTemplate(1)" class="text-[#2B3BA6] dark:text-blue-400 font-bold hover:underline">Mẫu 1 (TN 1 ĐA)</button> |
            <button onclick="loadSampleTemplate(2)" class="text-[#2B3BA6] dark:text-blue-400 font-bold hover:underline">Mẫu 2 (Đúng-Sai 2025)</button> |
            <button onclick="loadSampleTemplate(3)" class="text-[#2B3BA6] dark:text-blue-400 font-bold hover:underline">Mẫu 3 (Điền từ)</button> |
            <button onclick="loadSampleTemplate(4)" class="text-[#2B3BA6] dark:text-blue-400 font-bold hover:underline">Mẫu 4 (Tổng hợp)</button>
          </div>
        </div>
      </div>
    `;
  }

  // Default: Card Mode ("Thẻ") with pinned topBar & pinned right question list
  return `
    <div class="h-full flex flex-col min-h-0">
      <div class="shrink-0">${topBar}</div>
      <div class="flex-1 min-h-0 grid lg:grid-cols-4 gap-5 items-stretch">
        <div class="lg:col-span-3 h-full overflow-y-auto pr-1 space-y-4 pb-6">
        ${
          !ed.questions.length
            ? `<div class="bg-white dark:bg-slate-800 p-8 rounded-2xl border border-dashed border-slate-300 dark:border-slate-600 text-center space-y-4">
                <div class="text-3xl">📄</div>
                <h3 class="font-bold text-base">Tải đề có sẵn lên (.docx, .txt, .tex) hoặc chuyển sang chế độ &lt;&gt; Mã</h3>
                <p class="text-xs text-slate-500">Hệ thống tự động bóc tách câu hỏi, đáp án đúng, công thức Toán/Hóa và hình ảnh.</p>
                <div class="flex flex-wrap justify-center gap-3">
                  <label class="px-5 py-2.5 rounded-full bg-[#2B3BA6] text-white text-xs font-bold cursor-pointer shadow">
                    📤 Chọn file từ máy
                    <input type="file" accept=".docx,.txt,.tex,.md" class="hidden" onchange="uploadFileIntoEditor(this)" />
                  </label>
                  <button onclick="addBlankQuestion('single_choice')" class="px-5 py-2.5 rounded-full border border-slate-300 dark:border-slate-600 text-xs font-bold">+ Thêm câu hỏi thủ công</button>
                  <button onclick="switchEditorMode('code')" class="px-5 py-2.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">&lt;&gt; Dán văn bản / Mã</button>
                </div>
              </div>`
            : `<div class="space-y-4">
                ${ed.questions.map((q, idx) => renderEditorQuestionCard(q, idx)).join('')}
                <div class="flex flex-wrap gap-2 pt-2">
                  <button onclick="addBlankQuestion('single_choice')" class="px-4 py-2 rounded-full bg-white dark:bg-slate-800 border dark:border-slate-700 text-xs font-bold">+ Trắc nghiệm</button>
                  <button onclick="addBlankQuestion('multi_choice')" class="px-4 py-2 rounded-full bg-white dark:bg-slate-800 border dark:border-slate-700 text-xs font-bold">+ Nhiều đáp án</button>
                  <button onclick="addBlankQuestion('true_false')" class="px-4 py-2 rounded-full bg-white dark:bg-slate-800 border dark:border-slate-700 text-xs font-bold">+ Đúng/Sai 2025</button>
                  <button onclick="addBlankQuestion('short_answer')" class="px-4 py-2 rounded-full bg-white dark:bg-slate-800 border dark:border-slate-700 text-xs font-bold">+ Điền từ</button>
                  <button onclick="addBlankQuestion('essay')" class="px-4 py-2 rounded-full bg-white dark:bg-slate-800 border dark:border-slate-700 text-xs font-bold">+ Tự luận</button>
                </div>
              </div>`
        }
      </div>

      <!-- Right Sidebar: Danh sách câu hỏi (Pinned) -->
      <aside class="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700 h-full max-h-full flex flex-col space-y-3 shadow-sm overflow-hidden">
        <div class="flex items-center justify-between shrink-0">
          <span class="font-bold text-sm">Danh sách câu hỏi</span>
          <span class="px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-900/30 text-[#2B3BA6] dark:text-blue-300 text-xs font-bold">${ed.questions.length}</span>
        </div>
        <div class="grid grid-cols-2 gap-2 shrink-0">
          <button onclick="openDividePointsModal()" class="py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-xs font-bold hover:text-[#2B3BA6]">⊞ Chia điểm</button>
          <button onclick="openExamInfoModal()" class="py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-xs font-bold hover:text-[#2B3BA6]">ⓘ Thông tin đề</button>
        </div>
        <div class="grid grid-cols-6 gap-1.5 flex-1 min-h-0 overflow-y-auto content-start pt-1">
          ${ed.questions
            .map(
              (_, i) => `
            <button onclick="jumpToEditorCard(${i})" class="h-8 rounded-lg bg-slate-100 dark:bg-slate-700/70 hover:bg-[#2B3BA6] hover:text-white text-xs font-bold transition">${i + 1}</button>
          `
            )
            .join('')}
        </div>
      </aside>
      </div>
    </div>
  `;
}

function renderExamSettingsStep(ed) {
  return `
    <div class="max-w-4xl mx-auto bg-white dark:bg-slate-800 p-6 rounded-2xl border border-slate-200/80 dark:border-slate-700 space-y-5 shadow-sm">
      <div class="flex items-center justify-between border-b dark:border-slate-700 pb-3">
        <div>
          <h2 class="text-lg font-bold">⚙️ Cài đặt làm bài online</h2>
          <p class="text-xs text-slate-500">${escapeHtml(ed.title)} · ${ed.questions.length} câu hỏi</p>
        </div>
        <button onclick="state.editorMode='card'; render()" class="px-4 py-1.5 rounded-full bg-slate-100 dark:bg-slate-700 text-xs font-bold">← Quay lại sửa câu hỏi</button>
      </div>
      <div class="grid md:grid-cols-3 gap-4 text-sm">
        <div>
          <label class="text-xs font-bold">Môn học</label>
          <input value="${escapeHtml(ed.subject)}" oninput="state.editor.subject=this.value" class="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
        </div>
        <div>
          <label class="text-xs font-bold">Chế độ làm bài</label>
          <select onchange="state.editor.exam_kind=this.value" class="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600">
            <option value="exam" ${ed.exam_kind === 'exam' ? 'selected' : ''}>Kiểm tra (Tính giờ)</option>
            <option value="practice" ${ed.exam_kind === 'practice' ? 'selected' : ''}>Luyện tập (Biết Đ/S ngay)</option>
          </select>
        </div>
        <div>
          <label class="text-xs font-bold">Thời gian làm bài (phút, 0 = tự do)</label>
          <input type="number" min="0" value="${ed.duration_minutes}" oninput="state.editor.duration_minutes=Number(this.value)" class="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
        </div>
        <div>
          <label class="text-xs font-bold">Ai được phép làm</label>
          <select onchange="state.editor.access_type=this.value; render()" class="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600">
            <option value="public" selected>Tất cả mọi người (Link/QR)</option>
          </select>
        </div>
        <div>
          <label class="text-xs font-bold">Mật khẩu đề thi</label>
          <input value="${escapeHtml(ed.password)}" oninput="state.editor.password=this.value" placeholder="Bỏ trống nếu không đặt" class="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
        </div>
        <div>
          <label class="text-xs font-bold">Số lượt làm tối đa (0 = vô hạn)</label>
          <input type="number" min="0" value="${ed.max_attempts}" oninput="state.editor.max_attempts=Number(this.value)" class="mt-1 w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
        </div>
      </div>
      ${
        ed.access_type === 'class'
          ? `<div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border dark:border-slate-700">
              <div class="text-xs font-bold mb-2">Chọn lớp được giao:</div>
              <div class="flex flex-wrap gap-3">
                ${state.classes
                  .map(
                    (c) => `
                  <label class="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" ${ed.assigned_class_ids.includes(c.id) ? 'checked' : ''} onchange="toggleEditorClass(${c.id}, this.checked)" />
                    ${escapeHtml(c.name)}
                  </label>
                `
                  )
                  .join('')}
              </div>
            </div>`
          : ''
      }
      <div class="grid md:grid-cols-3 gap-3 text-xs pt-2">
        <label class="flex items-center gap-2"><input type="checkbox" ${ed.shuffle_questions ? 'checked' : ''} onchange="state.editor.shuffle_questions=this.checked" /> Đảo thứ tự câu hỏi</label>
        <label class="flex items-center gap-2"><input type="checkbox" ${ed.shuffle_options ? 'checked' : ''} onchange="state.editor.shuffle_options=this.checked" /> Đảo vị trí đáp án</label>
        <label class="flex items-center gap-2"><input type="checkbox" ${ed.anti_cheat_tab ? 'checked' : ''} onchange="state.editor.anti_cheat_tab=this.checked" /> Giám sát thoát màn hình (5s)</label>
        <label class="flex items-center gap-2"><input type="checkbox" ${ed.block_copy_paste ? 'checked' : ''} onchange="state.editor.block_copy_paste=this.checked" /> Chặn Copy / Paste</label>
        <label class="flex items-center gap-2"><input type="checkbox" ${ed.hide_wrong_answers ? 'checked' : ''} onchange="state.editor.hide_wrong_answers=this.checked" /> Ẩn đáp án đúng câu làm sai</label>
        <label class="flex items-center gap-2"><input type="checkbox" ${ed.computer_lab_mode ? 'checked' : ''} onchange="state.editor.computer_lab_mode=this.checked" /> Thi phòng máy (tự đăng xuất)</label>
      </div>
      <div class="flex justify-end gap-2 pt-3 border-t dark:border-slate-700">
        ${
          ed.is_guest_temp
            ? `<button onclick="startGuestEditorSession('practice')" class="px-6 py-3 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow">🎯 Ôn tập ngay (Không lưu)</button>
               <button onclick="startGuestEditorSession('exam')" class="px-6 py-3 rounded-full bg-[#2B3BA6] hover:bg-[#22307A] text-white text-sm font-bold shadow">📝 Thi thử ngay (Không lưu)</button>`
            : `<button onclick="saveExam()" class="px-8 py-3 rounded-full bg-[#2B3BA6] hover:bg-[#22307A] text-white text-sm font-bold shadow">💾 Xuất bản &amp; Lấy Link chia sẻ</button>`
        }
      </div>
    </div>
  `;
}

function jumpToEditorCard(idx) {
  const el = document.getElementById(`ed_qcard_${idx}`);
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function renderEditorQuestionCard(q, idx) {
  const typeLabels = {
    single_choice: 'TN 1 ĐA',
    multi_choice: 'TN nhiều ĐA',
    true_false: 'TN Đ/S',
    short_answer: 'Điền từ',
    essay: 'Tự luận',
  };

  let ansHtml = '';
  if (q.q_type === 'single_choice' || q.q_type === 'multi_choice') {
    ansHtml = `
      <div class="grid sm:grid-cols-2 gap-2 mt-2">
        ${(q.options || [])
          .map((opt, oi) => {
            const isRight = q.q_type === 'single_choice' ? Number(q.answer) === oi : Array.isArray(q.answer) && q.answer.includes(oi);
            return `
            <div class="space-y-1">
              <div class="flex items-center rounded-xl border transition overflow-hidden ${
                isRight
                  ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-900/20'
                  : 'border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900'
              }">
                <button type="button" onclick="setEditorMcAnswer(${idx}, ${oi}, ${!isRight})" class="w-9 h-9 shrink-0 font-bold text-xs flex items-center justify-center transition ${
                  isRight ? 'bg-emerald-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                }" title="Bấm để chọn làm đáp án đúng">${String.fromCharCode(65 + oi)}</button>
                <input value="${escapeHtml(opt)}" oninput="state.editor.questions[${idx}].options[${oi}]=this.value" class="flex-1 px-2.5 py-1.5 bg-transparent text-sm focus:outline-none" />
                ${isRight ? '<span class="pr-2.5 text-emerald-600 font-bold text-xs">✓</span>' : ''}
              </div>
              ${opt && (opt.includes('<img') || opt.includes('$')) ? `<div class="p-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 text-xs">${renderRichText(opt)}</div>` : ''}
            </div>
          `;
          })
          .join('')}
      </div>
      <button type="button" onclick="state.editor.questions[${idx}].options.push(''); render()" class="text-xs font-bold text-slate-500 hover:text-[#2B3BA6] mt-1">+ Thêm đáp án</button>
    `;
  } else if (q.q_type === 'true_false') {
    const tfAns = q.answer || {};
    ansHtml = `
      <div class="space-y-1.5 mt-2">
        ${(q.options || [])
          .map((opt, oi) => {
            const val = Boolean(tfAns[String(oi)]);
            return `
            <div class="flex items-center gap-2">
              <span class="font-bold text-xs w-5">${String.fromCharCode(97 + oi)})</span>
              <input value="${escapeHtml(opt)}" oninput="state.editor.questions[${idx}].options[${oi}]=this.value" class="flex-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm" />
              <button type="button" onclick="state.editor.questions[${idx}].answer['${oi}']=!Boolean(state.editor.questions[${idx}].answer['${oi}']); render()" class="px-3 py-1 rounded-full text-xs font-bold ${
                val ? 'bg-emerald-600 text-white' : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'
              }">${val ? '✓ Đúng' : '✕ Sai'}</button>
            </div>
          `;
          })
          .join('')}
      </div>
    `;
  } else if (q.q_type === 'short_answer') {
    const saVal = Array.isArray(q.answer) ? q.answer.join(' | ') : q.answer || '';
    ansHtml = `
      <div class="mt-2">
        <label class="text-xs font-bold">Đáp án đúng (ngăn cách nhiều đáp án bằng |):</label>
        <input value="${escapeHtml(saVal)}" oninput="state.editor.questions[${idx}].answer=this.value.split('|').map(s=>s.trim()).filter(Boolean)" class="mt-1 w-full px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900 text-sm" />
      </div>
    `;
  }

  return `
    <div id="ed_qcard_${idx}" class="p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 space-y-2.5 shadow-sm">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-xs">
          <span class="font-bold text-sm text-[#2B3BA6] dark:text-blue-400">Câu ${idx + 1}.</span>
          <input type="number" step="0.25" min="0.25" value="${q.points || 1}" oninput="state.editor.questions[${idx}].points=Number(this.value)" class="w-16 px-2 py-0.5 rounded-lg border text-xs dark:bg-slate-900 dark:border-slate-600" title="Nhập điểm" />
          <span class="text-slate-400">•</span>
          <select onchange="changeQuestionType(${idx}, this.value)" class="px-2 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-700 font-bold">
            ${Object.entries(typeLabels)
              .map(([k, lbl]) => `<option value="${k}" ${q.q_type === k ? 'selected' : ''}>${lbl}</option>`)
              .join('')}
          </select>
        </div>
        <button onclick="state.editor.questions.splice(${idx},1); render()" class="text-xs text-red-500 font-bold hover:underline">Xóa</button>
      </div>
      <textarea rows="2" oninput="state.editor.questions[${idx}].prompt=this.value" class="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50/50 dark:bg-slate-900 text-sm focus:outline-none focus:border-[#2B3BA6]">${escapeHtml(q.prompt)}</textarea>
      ${
        q.prompt && (q.prompt.includes('<img') || q.prompt.includes('$'))
          ? `<div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-blue-100 dark:border-slate-700 text-sm">
              <div class="text-[10px] font-bold uppercase text-slate-400 mb-1">Xem trước hình ảnh &amp; công thức</div>
              <div>${renderRichText(q.prompt)}</div>
            </div>`
          : ''
      }
      ${ansHtml}
      <div class="pt-1">
        <input value="${escapeHtml(q.explanation || '')}" oninput="state.editor.questions[${idx}].explanation=this.value" placeholder="+ Thêm lời giải / Hướng dẫn giải (hỗ trợ LaTeX $...$)" class="w-full px-3 py-1.5 rounded-xl border border-amber-200/70 dark:border-slate-700 bg-amber-50/30 dark:bg-slate-900 text-xs" />
      </div>
    </div>
  `;
}

function changeQuestionType(idx, newType) {
  const q = state.editor.questions[idx];
  q.q_type = newType;
  if ((newType === 'single_choice' || newType === 'multi_choice') && (!q.options || !q.options.length)) {
    q.options = ['', '', '', ''];
    q.answer = newType === 'single_choice' ? 0 : [0];
  } else if (newType === 'true_false') {
    q.options = q.options?.length === 4 ? q.options : ['', '', '', ''];
    q.answer = { '0': true, '1': false, '2': true, '3': false };
  } else if (newType === 'short_answer') {
    q.options = [];
    q.answer = [''];
  }
  render();
}

function openDividePointsModal() {
  const ed = state.editor;
  const qs = ed.questions || [];
  const typeNames = {
    single_choice: 'câu trắc nghiệm 1 đáp án',
    multi_choice: 'câu trắc nghiệm nhiều đáp án',
    true_false: 'câu đúng sai',
    short_answer: 'câu điền từ',
    essay: 'câu tự luận',
  };
  const byType = {};
  qs.forEach((q) => {
    byType[q.q_type] = byType[q.q_type] || { count: 0, sum: 0 };
    byType[q.q_type].count += 1;
    byType[q.q_type].sum += Number(q.points || 0);
  });
  const totalPts = Math.round(qs.reduce((a, q) => a + Number(q.points || 0), 0) * 100) / 100;

  openModal(`
    <div class="space-y-4">
      <div class="flex justify-between items-center border-b dark:border-slate-700 pb-2.5">
        <h3 class="font-bold text-lg">Chia điểm nhanh</h3>
        <button onclick="closeModal()" class="text-xs font-bold text-slate-500">✕</button>
      </div>
      <div class="text-sm font-bold">Tổng điểm hiện tại: <span id="div-live-total" class="text-[#2B3BA6] dark:text-blue-400">${totalPts}</span></div>
      <div class="space-y-2.5 text-sm">
        ${Object.entries(byType)
          .map(
            ([t, info]) => `
          <div class="flex items-center justify-between gap-3 p-3 rounded-xl border dark:border-slate-700 bg-slate-50/60 dark:bg-slate-900/50">
            <div>Tổng điểm <b>${typeNames[t] || t}</b> <span class="text-xs text-slate-400">(${info.count} Câu)</span></div>
            <input type="number" step="0.25" min="0" data-div-type="${t}" value="${Math.round(info.sum * 100) / 100}" oninput="updateDivideTotalPreview()" class="w-24 px-3 py-1.5 rounded-xl border dark:bg-slate-800 dark:border-slate-600 text-center font-bold" />
          </div>
        `
          )
          .join('')}
      </div>
      <div class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border dark:border-slate-700 space-y-2 text-xs">
        <div class="font-bold text-sm">Cấu hình thang điểm cho câu hỏi đúng sai</div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
          ${[0, 1, 2, 3]
            .map(
              (i) => `
            <div>
              <label class="block text-slate-500 mb-1">Trả lời đúng ${i + 1} ý (%)</label>
              <input type="number" value="${ed.tf_scoring[i]}" oninput="state.editor.tf_scoring[${i}]=Number(this.value)" class="w-full px-2.5 py-1.5 rounded-lg border dark:bg-slate-800 dark:border-slate-600 font-bold" />
            </div>
          `
            )
            .join('')}
        </div>
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button onclick="closeModal()" class="px-5 py-2 rounded-xl border dark:border-slate-700 text-xs font-bold">Đóng</button>
        <button onclick="applyDividePoints()" class="px-6 py-2 rounded-xl bg-[#2B3BA6] text-white text-xs font-bold">Chia</button>
      </div>
    </div>
  `);
}

function updateDivideTotalPreview() {
  let sum = 0;
  document.querySelectorAll('[data-div-type]').forEach((el) => (sum += Number(el.value || 0)));
  const lbl = document.getElementById('div-live-total');
  if (lbl) lbl.textContent = Math.round(sum * 100) / 100;
}

function applyDividePoints() {
  const qs = state.editor.questions || [];
  const typeTotals = {};
  const typeCounts = {};
  document.querySelectorAll('[data-div-type]').forEach((el) => {
    typeTotals[el.dataset.divType] = Number(el.value || 0);
  });
  qs.forEach((q) => (typeCounts[q.q_type] = (typeCounts[q.q_type] || 0) + 1));
  qs.forEach((q) => {
    const cnt = typeCounts[q.q_type] || 1;
    const tot = typeTotals[q.q_type] ?? 0;
    q.points = Math.round((tot / cnt) * 1000) / 1000;
  });
  closeModal();
  toast('Đã chia điểm theo từng loại câu hỏi!', 'success');
  render();
}

function openExamInfoModal() {
  const qs = state.editor.questions || [];
  const typeLabels = {
    single_choice: 'Trắc nghiệm 1 đáp án',
    multi_choice: 'Trắc nghiệm nhiều đáp án',
    true_false: 'Đúng sai',
    short_answer: 'Điền từ',
    essay: 'Tự luận',
  };
  const grouped = {};
  let noExp = 0;
  qs.forEach((q, idx) => {
    grouped[q.q_type] = grouped[q.q_type] || [];
    grouped[q.q_type].push(idx);
    if (!q.explanation || !q.explanation.trim()) noExp++;
  });

  openModal(`
    <div class="space-y-4 text-sm">
      <div class="flex justify-between items-center border-b dark:border-slate-700 pb-2.5">
        <h3 class="font-bold text-lg">Thông tin đề</h3>
        <button onclick="closeModal()" class="text-xs font-bold text-slate-500">✕</button>
      </div>
      <div class="flex flex-wrap items-center gap-2 text-xs">
        <span class="font-bold text-sm mr-1">Tổng số câu trong đề thi: ${qs.length} câu</span>
        ${Object.entries(grouped)
          .map(
            ([t, idxs]) =>
              `<span class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 font-semibold"><b class="text-[#2B3BA6] dark:text-blue-300">${idxs.length}</b> câu ${typeLabels[t] || t}</span>`
          )
          .join('')}
        <span class="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 font-semibold">Chưa có lời giải: ${noExp}</span>
      </div>
      <div class="border dark:border-slate-700 rounded-xl overflow-hidden max-h-[55vh] overflow-y-auto">
        <table class="w-full text-xs text-left">
          <thead class="bg-slate-50 dark:bg-slate-900 text-slate-500 border-b dark:border-slate-700">
            <tr>
              <th class="py-2.5 px-3">THÔNG TIN</th>
              <th class="py-2.5 px-3 text-center">SỐ LƯỢNG</th>
              <th class="py-2.5 px-3">DANH SÁCH CÁC CÂU</th>
            </tr>
          </thead>
          <tbody class="divide-y dark:divide-slate-700">
            ${Object.entries(grouped)
              .map(
                ([t, idxs]) => `
              <tr>
                <td class="py-3 px-3 font-bold align-top">Tổng số câu ${typeLabels[t] || t}</td>
                <td class="py-3 px-3 font-bold text-center align-top">${idxs.length}</td>
                <td class="py-3 px-3">
                  <div class="flex flex-wrap gap-1.5">
                    ${idxs
                      .map(
                        (qi) =>
                          `<button onclick="closeModal(); jumpToEditorCard(${qi})" class="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 hover:bg-[#2B3BA6] hover:text-white font-semibold">Câu ${qi + 1}</button>`
                      )
                      .join('')}
                  </div>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `);
}

function validateEditorQuestions() {
  const qs = state.editor?.questions || [];
  const warnings = [];
  let expected = 1;
  const seen = new Set();
  qs.forEach((q, idx) => {
    const qNum = q.num || idx + 1;
    if (seen.has(qNum)) {
      warnings.push({ type: 'order', index: idx, message: `Thứ tự câu hỏi bị trùng tại vị trí ${idx + 1}: Câu ${qNum}.` });
    } else if (qNum !== expected) {
      warnings.push({ type: 'order', index: idx, message: `Thứ tự câu hỏi bị sai thứ tự: Câu ${qNum} (mong đợi Câu ${expected}).` });
    }
    seen.add(qNum);
    expected = qNum + 1;
    if ((q.q_type === 'single_choice' || q.q_type === 'multi_choice') && (q.options || []).length < 2) {
      warnings.push({ type: 'missing_options', index: idx, message: `Câu ${idx + 1} chỉ có ${(q.options || []).length} phương án (cần ít nhất 2).` });
    }
    if (q.q_type === 'true_false' && (q.options || []).length < 4) {
      warnings.push({ type: 'missing_tf', index: idx, message: `Câu ${idx + 1} (Đúng/Sai) hiện có ${(q.options || []).length}/4 ý.` });
    }
    if ((q.q_type === 'single_choice' || q.q_type === 'multi_choice') && (q.answer === null || q.answer === undefined || (Array.isArray(q.answer) && !q.answer.length))) {
      warnings.push({ type: 'missing_answer', index: idx, message: `Câu ${idx + 1} chưa được chọn đáp án đúng.` });
    }
  });
  return warnings;
}

function runExamValidation(showIfClean = false) {
  const warnings = validateEditorQuestions();
  if (warnings.length > 0) showExamWarningsModal(warnings);
  else if (showIfClean) toast('✅ Đề thi hợp lệ! Không phát hiện lỗi thứ tự hoặc thiếu đáp án.', 'success');
}

function showExamWarningsModal(warnings) {
  const hasOrderErr = warnings.some((w) => w.type === 'order');
  openModal(`
    <div class="space-y-4">
      <div class="flex justify-between items-center">
        <h3 class="font-bold text-lg text-amber-600">⚠️ Cảnh báo (${warnings.length} vấn đề)</h3>
        <button onclick="closeModal()" class="text-xs font-bold text-slate-500">Đóng</button>
      </div>
      <p class="text-xs text-slate-500">Phát hiện vấn đề về thứ tự câu hỏi hoặc thiếu đáp án trong đề thi:</p>
      <div class="max-h-60 overflow-y-auto space-y-2 text-xs">
        ${warnings
          .map(
            (w) => `
          <div class="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 flex items-center justify-between gap-2">
            <span>${escapeHtml(w.message)}</span>
            <button onclick="closeModal(); jumpToEditorCard(${w.index})" class="px-2.5 py-1 rounded-full bg-white dark:bg-slate-800 border font-bold shrink-0">Xem câu</button>
          </div>
        `
          )
          .join('')}
      </div>
      <div class="flex justify-end gap-2 pt-2">
        <button onclick="closeModal()" class="px-4 py-2 rounded-full bg-slate-100 dark:bg-slate-700 text-xs font-bold">Đóng</button>
        ${hasOrderErr ? `<button onclick="closeModal(); autoFixQuestionOrder()" class="px-5 py-2 rounded-full bg-[#2B3BA6] text-white text-xs font-bold">Tự động sửa STT</button>` : ''}
      </div>
    </div>
  `);
}

function autoFixQuestionOrder() {
  (state.editor?.questions || []).forEach((q, idx) => (q.num = idx + 1));
  if (state.editorMode === 'code') state.editorCodeText = questionsToAzotaCode(state.editor);
  toast('Đã tự động đánh lại số thứ tự câu 1 → ' + (state.editor?.questions?.length || 0), 'success');
  render();
}

function downloadExamAsTxt() {
  const txt = questionsToAzotaCode(state.editor);
  const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(state.editor?.title || 'de_thi').replace(/[^\w\s-]/g, '')}.txt`;
  a.click();
}

function autoFormatExamContent() {
  (state.editor?.questions || []).forEach((q) => {
    q.prompt = (q.prompt || '').replace(/\s{2,}/g, ' ').trim();
    q.options = (q.options || []).map((o) => (o || '').replace(/\s{2,}/g, ' ').trim());
  });
  if (state.editorMode === 'code') state.editorCodeText = questionsToAzotaCode(state.editor);
  toast('Đã tự động định dạng lại khoảng trắng & nội dung đề!', 'success');
  render();
}

function applyChemistryFormat() {
  const subMap = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉' };
  const fmt = (s) =>
    String(s || '').replace(/([A-Za-z\)])(\d+)/g, (m, p1, digits) => p1 + digits.split('').map((d) => subMap[d] || d).join(''));
  (state.editor?.questions || []).forEach((q) => {
    q.prompt = fmt(q.prompt);
    q.options = (q.options || []).map(fmt);
    q.explanation = fmt(q.explanation);
  });
  if (state.editorMode === 'code') state.editorCodeText = questionsToAzotaCode(state.editor);
  toast('Đã bật chuyển đổi chỉ số công thức hóa học!', 'success');
  render();
}

function openAiPromptModal() {
  const promptText = `Hãy chuyển đổi toàn bộ đề thi / tài liệu đính kèm thành văn bản thuần (Plaintext) chuẩn cấu trúc sau để tôi dán vào hệ thống NextStudy. Tuyệt đối KHÔNG thêm lời chào hay giải thích thừa ngoài cấu trúc dưới đây:

1. PHÂN PHẦN / NHÓM (nếu có):
Ghi: PHẦN I. <Tên phần> (hoặc Phần 1: <Tên phần>)

2. ĐÁNH SỐ CÂU HỎI:
Mỗi câu bắt đầu bằng: Câu 1., Câu 2., ... (số thứ tự liên tục 1, 2, 3...).

3. CÁC DẠNG CÂU HỎI & ĐÁP ÁN:
- Trắc nghiệm 1 đáp án: Các phương án ghi A., B., C., D. (mỗi phương án 1 dòng). Đánh dấu dấu * ngay trước chữ cái của đáp án đúng (ví dụ: *B. 9).
- Trắc nghiệm nhiều đáp án: Đánh dấu * trước tất cả các phương án đúng (ví dụ: *A. ... và *C. ...).
- Câu hỏi Đúng - Sai (THPT 2025): Các ý con ghi a), b), c), d) (mỗi ý 1 dòng). Ý Đúng thì thêm * ngay trước chữ cái (ví dụ: *a) ...), ý Sai giữ nguyên (ví dụ: b) ...).
- Câu hỏi Trả lời ngắn / Điền từ: Ngay dưới câu hỏi ghi 1 dòng: Đáp án: <giá trị> (nhiều đáp án đúng ngăn cách bằng dấu |, ví dụ: Đáp án: 134 | 134,0).
- Câu Tự luận: Chỉ ghi đề bài (không ghi A./a)/Đáp án:).

4. LỜI GIẢI CHI TIẾT (nếu đề có):
Ngay dưới các phương án của câu đó, thêm 1 dòng: Lời giải
Các dòng tiếp theo ghi nội dung giải thích (trong lời giải câu Đúng-Sai dùng a- b- c- d- thay vì a) b) c) d)).

5. CÔNG THỨC TOÁN & HÓA HỌC:
- Công thức Toán viết bằng LaTeX trong cặp dấu $...$ (ví dụ: $\\frac{a}{b}$, $x^2 + 2x$).
- Công thức Hóa học dùng chỉ số dưới Unicode (ví dụ: H₂SO₄, CH₃COOH, Fe₂O₃).

Hãy bắt đầu chuyển đổi đề thi sau đây:`;

  openModal(`
    <div class="space-y-4">
      <div class="flex justify-between items-center border-b dark:border-slate-700 pb-2.5">
        <h3 class="font-bold text-lg">🤖 Prompt gửi AI (ChatGPT / Gemini) tạo đề Plaintext</h3>
        <button onclick="closeModal()" class="text-xs font-bold text-slate-500">✕</button>
      </div>
      <p class="text-xs text-slate-500">Copy đoạn Prompt dưới đây gửi kèm file PDF / ảnh chụp đề / văn bản lộn xộn cho AI. Sau đó copy kết quả AI trả về dán vào tab <b>&lt;&gt; Mã</b> để tạo đề chuẩn 100%:</p>
      <textarea id="ai-prompt-box" rows="13" readonly class="w-full p-3 rounded-xl border dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono leading-relaxed">${escapeHtml(promptText)}</textarea>
      <div class="flex flex-wrap justify-end gap-2">
        <button onclick="closeModal(); switchEditorMode('code')" class="px-4 py-2 rounded-full border dark:border-slate-700 text-xs font-bold">Mở tab &lt;&gt; Mã để dán</button>
        <button onclick="navigator.clipboard.writeText(document.getElementById('ai-prompt-box').value); toast('Đã copy Prompt! Hãy gửi kèm đề cho AI.', 'success')" class="px-5 py-2 rounded-full bg-[#2B3BA6] text-white text-xs font-bold shadow">📋 Copy Prompt</button>
      </div>
    </div>
  `);
}

function openFormulaModal() {
  const formulas = [
    { label: 'Phân số', code: '$\\frac{a}{b}$' },
    { label: 'Căn bậc 2', code: '$\\sqrt{x}$' },
    { label: 'Lũy thừa', code: '$x^{2}$' },
    { label: 'Tích phân', code: '$\\int_{a}^{b} f(x)\\,dx$' },
    { label: 'Tổng Sigma', code: '$\\sum_{i=1}^{n} x_i$' },
    { label: 'Hệ phương trình', code: '$\\begin{cases} x + y = 1 \\\\ x - y = 0 \\end{cases}$' },
    { label: 'Mũi tên pư', code: '$\\xrightarrow{t^o}$' },
    { label: 'Thuận nghịch', code: '$\\rightleftharpoons$' },
    { label: 'Khác / Bằng', code: '$\\neq \\; \\leq \\; \\geq$' },
  ];
  openModal(`
    <div class="space-y-3 text-xs">
      <div class="flex justify-between items-center"><h3 class="font-bold text-base">∑ Soạn thảo &amp; Copy Công thức LaTeX</h3><button onclick="closeModal()" class="font-bold text-slate-500">Đóng</button></div>
      <p class="text-slate-500">Bấm vào công thức để copy rồi dán (<b>Ctrl+V</b>) vào câu hỏi hoặc đáp án:</p>
      <div class="grid grid-cols-3 gap-2">
        ${formulas
          .map(
            (f) => `
          <button onclick="navigator.clipboard.writeText('${f.code.replace(/\\/g, '\\\\')}'); toast('Đã copy: ${f.label}','success')" class="p-2.5 rounded-xl border dark:border-slate-700 hover:border-[#2B3BA6] text-left bg-slate-50 dark:bg-slate-900">
            <div class="font-bold">${f.label}</div>
            <div class="font-mono text-[10px] text-slate-400 truncate mt-0.5">${escapeHtml(f.code)}</div>
          </button>
        `
          )
          .join('')}
      </div>
    </div>
  `);
}

function showShortcutsModal() {
  openModal(`
    <div class="space-y-3 text-xs">
      <div class="flex justify-between items-center"><h3 class="font-bold text-base">⌨️ Phím tắt soạn đề</h3><button onclick="closeModal()" class="font-bold text-slate-500">Đóng</button></div>
      <div class="grid grid-cols-2 gap-2">
        <div class="p-2 rounded-lg bg-slate-50 dark:bg-slate-900"><b>Alt + 1</b>: Thêm TN 1 đáp án</div>
        <div class="p-2 rounded-lg bg-slate-50 dark:bg-slate-900"><b>Alt + 2</b>: Thêm Đúng / Sai</div>
        <div class="p-2 rounded-lg bg-slate-50 dark:bg-slate-900"><b>Alt + 3</b>: Thêm Điền từ</div>
        <div class="p-2 rounded-lg bg-slate-50 dark:bg-slate-900"><b>Alt + 4</b>: Thêm Tự luận</div>
        <div class="p-2 rounded-lg bg-slate-50 dark:bg-slate-900"><b>Alt + 6</b>: Thêm TN nhiều ĐA</div>
      </div>
    </div>
  `);
}

document.addEventListener('keydown', (e) => {
  if (state.view !== 'teacher' || state.teacherTab !== 'create' || !state.editor || !e.altKey) return;
  const map = { '1': 'single_choice', '2': 'true_false', '3': 'short_answer', '4': 'essay', '6': 'multi_choice' };
  if (map[e.key]) {
    e.preventDefault();
    addBlankQuestion(map[e.key]);
    toast(`Đã thêm câu (${map[e.key]})`, 'info');
  }
});

function renderPreparingExamModal(step) {
  const steps = ['Đọc file', 'Phân tích nội dung', 'Dựng công thức', 'Hiển thị câu hỏi'];
  openModal(`
    <div class="space-y-4">
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-xl bg-blue-50 dark:bg-blue-900/30 text-[#2B3BA6] flex items-center justify-center text-lg">📄</div>
        <div>
          <h3 class="font-bold text-base">Đang chuẩn bị đề</h3>
          <p class="text-xs text-slate-500">Đề nhiều câu hoặc nhiều công thức có thể mất vài giây.</p>
        </div>
      </div>
      <div class="flex flex-wrap gap-3 text-xs pt-1">
        ${steps
          .map((lbl, i) => {
            if (i < step) return `<span class="font-bold text-emerald-600">✅ ${lbl}</span>`;
            if (i === step) return `<span class="font-bold text-[#2B3BA6] animate-pulse">⏳ ${lbl}</span>`;
            return `<span class="text-slate-400">○ ${lbl}</span>`;
          })
          .join('')}
      </div>
      <div class="space-y-2 pt-2">
        <div class="h-12 rounded-xl bg-slate-100 dark:bg-slate-700 animate-pulse"></div>
        <div class="h-12 rounded-xl bg-slate-100 dark:bg-slate-700 animate-pulse"></div>
      </div>
    </div>
  `);
}

async function uploadFileIntoEditor(inputEl) {
  if (!inputEl.files.length) return;
  const fd = new FormData();
  fd.append('file', inputEl.files[0]);
  try {
    renderPreparingExamModal(1);
    const endpoint = state.editor?.is_guest_temp ? '/api/exams/parse-guest' : '/api/exams/parse';
    const parsed = await api(endpoint, { method: 'POST', body: fd });
    renderPreparingExamModal(2);
    state.editor.groups = parsed.groups || [];
    state.editor.questions = parsed.questions || [];
    if (parsed.detected_subject) state.editor.subject = parsed.detected_subject;
    if (!state.editor.title || state.editor.title === 'Đề thi mới') {
      state.editor.title = inputEl.files[0].name.replace(/\.[^.]+$/, '');
    }
    renderPreparingExamModal(3);
    closeModal();
    toast(`Đã bóc ${parsed.total_questions} câu (${parsed.detected_subject || 'Chung'})!`, 'success');
    render();
    if (parsed.warnings?.length) showExamWarningsModal(parsed.warnings);
  } catch (e) {
    closeModal();
    toast(e.message, 'error');
  }
}

async function parseFromCodeEditor() {
  const txt = document.getElementById('azota-code-textarea')?.value || state.editorCodeText;
  if (!txt.trim()) return toast('Chưa có nội dung mã đề', 'error');
  const fd = new FormData();
  fd.append('raw_text', txt);
  try {
    const endpoint = state.editor?.is_guest_temp ? '/api/exams/parse-guest' : '/api/exams/parse';
    const parsed = await api(endpoint, { method: 'POST', body: fd });
    state.editor.groups = parsed.groups || [];
    state.editor.questions = parsed.questions || [];
    if (parsed.detected_subject) state.editor.subject = parsed.detected_subject;
    toast(`Đã đồng bộ ${parsed.total_questions} câu (${parsed.detected_subject || 'Chung'})!`, 'success');
    render();
    if (parsed.warnings?.length) showExamWarningsModal(parsed.warnings);
  } catch (e) {
    toast(e.message, 'error');
  }
}

function loadSampleTemplate(num) {
  const samples = {
    1: `Phần 1: Trắc nghiệm 1 đáp án\nCâu 1: Giá trị của $2^3 + 1$ bằng bao nhiêu?\nA. 7\n*B. 9\nC. 8\nD. 6\nLời giải\nTa có $2^3 = 8 \\Rightarrow 8 + 1 = 9$.`,
    2: `Phần 2: Trắc nghiệm Đúng - Sai (2025)\nCâu 1: Cho số tự nhiên $n = 6$.\n*a) $n$ là số chẵn.\nb) $n$ là số nguyên tố.\n*c) $n$ chia hết cho 3.\nd) $n > 10$.`,
    3: `Phần 3: Điền từ / Trả lời ngắn\nCâu 1: Thủ đô của Việt Nam là gì?\nĐáp án: Hà Nội | Ha Noi`,
    4: `Phần 1: Trắc nghiệm\nCâu 1: Amine nào là amine bậc hai?\nA. CH₃CH₂NH₂\n*B. CH₃NHCH₃\nC. CH₃NH₂\nD. (CH₃)₃N\n\nPhần 2: Đúng - Sai\nCâu 2: Cho hàm số $y = x^2 - 4x + 3$.\n*a) Đỉnh là $I(2; -1)$.\nb) Đồng biến trên $(-\\infty; 2)$.\n*c) Có 2 nghiệm phân biệt.\nd) GTNN bằng 0.`,
  };
  state.editorCodeText = samples[num] || samples[1];
  const ta = document.getElementById('azota-code-textarea');
  if (ta) ta.value = state.editorCodeText;
  parseFromCodeEditor();
}

function toggleEditorClass(cid, checked) {
  const arr = state.editor.assigned_class_ids;
  if (checked && !arr.includes(cid)) arr.push(cid);
  if (!checked) state.editor.assigned_class_ids = arr.filter((x) => x !== cid);
}

function setEditorMcAnswer(qIdx, optIdx, checked) {
  const q = state.editor.questions[qIdx];
  if (q.q_type === 'single_choice') {
    q.answer = optIdx;
  } else {
    let arr = Array.isArray(q.answer) ? [...q.answer] : [];
    if (checked && !arr.includes(optIdx)) arr.push(optIdx);
    if (!checked) arr = arr.filter((x) => x !== optIdx);
    q.answer = arr;
  }
  render();
}

function addBlankQuestion(qType) {
  const base = { group_index: null, q_type: qType, prompt: '', options: [], answer: null, explanation: '', points: 1.0, cognitive_level: 'NB', yccd: '' };
  if (qType === 'single_choice' || qType === 'multi_choice') {
    base.options = ['', '', '', ''];
    base.answer = qType === 'single_choice' ? 0 : [0];
  } else if (qType === 'true_false') {
    base.options = ['', '', '', ''];
    base.answer = { '0': true, '1': false, '2': true, '3': false };
  } else if (qType === 'short_answer') {
    base.answer = [''];
  }
  state.editor.questions.push(base);
  render();
}

async function saveExam() {
  const ed = state.editor;
  if (!ed.title.trim()) return toast('Vui lòng nhập tên đề thi', 'error');
  if (!ed.questions.length) return toast('Đề thi phải có ít nhất 1 câu hỏi', 'error');
  try {
    let saved;
    if (ed.id) {
      const res = await api(`/api/exams/${ed.id}`, { method: 'PUT', body: JSON.stringify(ed) });
      saved = res.exam;
      toast('Đã cập nhật đề thi!', 'success');
    } else {
      const res = await api('/api/exams', { method: 'POST', body: JSON.stringify(ed) });
      saved = res.exam;
      toast('Đã xuất bản đề thi thành công!', 'success');
    }
    state.editor = null;
    state.teacherTab = 'exams';
    await loadTeacherData();
    render();
    if (saved?.share_code) showQrModal(saved.share_code, saved.title);
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function editExam(id) {
  const res = await api(`/api/exams/${id}`);
  const ex = res.exam;
  const groupIdToIdx = {};
  ex.groups.forEach((g, i) => (groupIdToIdx[g.id] = i));
  ex.questions.forEach((q) => {
    q.group_index = q.group_id ? groupIdToIdx[q.group_id] ?? null : null;
  });
  state.editor = ex;
  state.teacherTab = 'create';
  render();
}

async function deleteExam(id) {
  if (!confirm('Bạn chắc chắn muốn xóa đề thi này?')) return;
  await api(`/api/exams/${id}`, { method: 'DELETE' });
  toast('Đã xóa đề thi', 'info');
  await loadTeacherData();
  render();
}

// ---------- Question Bank ----------
function renderQuestionBank() {
  return `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 class="text-xl font-bold">Ngân hàng câu hỏi <span class="text-sm font-semibold text-slate-400">· ${state.bankQuestions.length} câu</span></h1>
        </div>
        <button onclick="openAddBankModal()" class="px-5 py-2.5 rounded-full bg-[#2B3BA6] text-white text-xs font-bold shadow">+ Thêm câu hỏi</button>
      </div>
      <div class="space-y-2">
        ${
          state.bankQuestions.length
            ? state.bankQuestions
                .map(
                  (q) => `
            <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700 flex justify-between gap-4">
              <div>
                <div class="flex gap-2 text-xs mb-1">
                  <span class="px-2 py-0.5 rounded-full bg-blue-50 text-[#2B3BA6] dark:bg-blue-900/30 dark:text-blue-300 font-bold">${q.cognitive_level}</span>
                  <span class="px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700">${escapeHtml(q.subject || 'Chung')}</span>
                  <span class="text-slate-400">${escapeHtml(q.yccd)}</span>
                </div>
                <div class="text-sm font-semibold">${renderRichText(q.prompt)}</div>
              </div>
              <button onclick="deleteBankQ(${q.id})" class="text-xs text-red-500 font-semibold self-start">Xóa</button>
            </div>
          `
                )
                .join('')
            : '<div class="bg-white dark:bg-slate-800 p-10 rounded-2xl text-center text-sm text-slate-500 border dark:border-slate-700">Ngân hàng câu hỏi đang trống.</div>'
        }
      </div>
    </div>
  `;
}

function openAddBankModal() {
  openModal(`
    <h3 class="font-bold text-lg mb-3">Thêm câu hỏi vào Ngân hàng</h3>
    <form onsubmit="submitBankQ(event)" class="space-y-3 text-sm">
      <div class="grid grid-cols-3 gap-2">
        <input id="bk-subj" placeholder="Môn học" class="px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
        <input id="bk-chap" placeholder="Chương" class="px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
        <select id="bk-lvl" class="px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600">
          <option value="NB">Nhận biết (NB)</option>
          <option value="TH">Thông hiểu (TH)</option>
          <option value="VD">Vận dụng (VD)</option>
          <option value="VDC">Vận dụng cao (VDC)</option>
        </select>
      </div>
      <input id="bk-yccd" placeholder="Yêu cầu cần đạt (YCCĐ)" class="w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
      <textarea id="bk-prompt" required rows="3" placeholder="Nội dung câu hỏi..." class="w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600"></textarea>
      <div class="grid grid-cols-2 gap-2">
        <input id="bk-a" placeholder="Đáp án A" class="px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
        <input id="bk-b" placeholder="Đáp án B" class="px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
        <input id="bk-c" placeholder="Đáp án C" class="px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
        <input id="bk-d" placeholder="Đáp án D" class="px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
      </div>
      <select id="bk-ans" class="w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600">
        <option value="0">Đáp án đúng: A</option>
        <option value="1">Đáp án đúng: B</option>
        <option value="2">Đáp án đúng: C</option>
        <option value="3">Đáp án đúng: D</option>
      </select>
      <button type="submit" class="w-full py-2.5 rounded-full bg-[#2B3BA6] text-white font-bold">Lưu vào ngân hàng</button>
    </form>
  `);
}

async function submitBankQ(e) {
  e.preventDefault();
  await api('/api/bank', {
    method: 'POST',
    body: JSON.stringify({
      subject: document.getElementById('bk-subj').value,
      chapter: document.getElementById('bk-chap').value,
      cognitive_level: document.getElementById('bk-lvl').value,
      yccd: document.getElementById('bk-yccd').value,
      q_type: 'single_choice',
      prompt: document.getElementById('bk-prompt').value,
      options: [
        document.getElementById('bk-a').value,
        document.getElementById('bk-b').value,
        document.getElementById('bk-c').value,
        document.getElementById('bk-d').value,
      ],
      answer: Number(document.getElementById('bk-ans').value),
    }),
  });
  closeModal();
  toast('Đã lưu câu hỏi!', 'success');
  await loadTeacherData();
  render();
}

async function deleteBankQ(id) {
  await api(`/api/bank/${id}`, { method: 'DELETE' });
  await loadTeacherData();
  render();
}

// ---------- Teacher Classes ----------
function renderTeacherClasses() {
  return `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-xl font-bold">Lớp học <span class="text-sm font-semibold text-slate-400">· ${state.classes.length} lớp</span></h1>
        <button onclick="openCreateClassModal()" class="px-5 py-2.5 rounded-full bg-[#2B3BA6] text-white text-xs font-bold shadow">+ Tạo lớp mới</button>
      </div>
      ${
        state.classes.length
          ? `<div class="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
              ${state.classes
                .map(
                  (c) => `
                <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-700 space-y-3 shadow-sm">
                  <div class="flex justify-between items-start">
                    <div>
                      <h4 class="font-bold text-base">${escapeHtml(c.name)}</h4>
                      <p class="text-xs text-slate-500">Khối ${escapeHtml(c.grade || '-')} · ${c.student_count} học sinh</p>
                    </div>
                    <span class="px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-900/30 text-[#2B3BA6] dark:text-blue-300 font-mono text-xs font-bold">${c.join_code}</span>
                  </div>
                  <button onclick="openClassDetailModal(${c.id})" class="w-full py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-xs font-bold hover:text-[#2B3BA6]">👥 Học sinh &amp; Bảng tin</button>
                </div>
              `
                )
                .join('')}
            </div>`
          : `<div class="bg-white dark:bg-slate-800 p-10 rounded-2xl text-center text-sm text-slate-500 border dark:border-slate-700">Chưa có lớp học nào. Hãy tạo lớp để quản lý học sinh và giao bài.</div>`
      }
    </div>
  `;
}

function openCreateClassModal() {
  openModal(`
    <h3 class="font-bold text-lg mb-3">Tạo lớp học mới</h3>
    <form onsubmit="submitCreateClass(event)" class="space-y-3 text-sm">
      <input id="cls-name" required placeholder="Tên lớp (vd: 10A1)" class="w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
      <input id="cls-grade" placeholder="Khối (vd: 10)" class="w-full px-3 py-2 rounded-xl border dark:bg-slate-900 dark:border-slate-600" />
      <button type="submit" class="w-full py-2.5 rounded-full bg-[#2B3BA6] text-white font-bold">Tạo lớp</button>
    </form>
  `);
}

async function submitCreateClass(e) {
  e.preventDefault();
  await api('/api/classes', {
    method: 'POST',
    body: JSON.stringify({ name: document.getElementById('cls-name').value, grade: document.getElementById('cls-grade').value }),
  });
  closeModal();
  toast('Đã tạo lớp!', 'success');
  await loadTeacherData();
  render();
}

async function openClassDetailModal(classId) {
  const data = await api(`/api/classes/${classId}`);
  const cls = data.class;
  openModal(`
    <div class="space-y-4">
      <div class="flex justify-between items-center">
        <h3 class="font-bold text-lg">${escapeHtml(cls.name)} (Mã lớp: ${cls.join_code})</h3>
        <button onclick="closeModal()" class="text-sm text-slate-500">Đóng</button>
      </div>
      <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border dark:border-slate-700 space-y-2">
        <div class="text-xs font-bold">Cấp nhanh tài khoản Học sinh (mỗi dòng 1 tên, mật khẩu mặc định 123456):</div>
        <textarea id="bulk-names" rows="2" placeholder="Nguyễn Văn A&#10;Trần Thị B" class="w-full p-2 rounded-lg border text-xs dark:bg-slate-800 dark:border-slate-600"></textarea>
        <button onclick="bulkAddStudents(${classId})" class="px-4 py-1.5 rounded-full bg-emerald-600 text-white text-xs font-bold">Tạo &amp; Thêm vào lớp</button>
      </div>
      <div>
        <h4 class="font-bold text-sm mb-2">Danh sách học sinh (${data.members.length})</h4>
        <div class="max-h-40 overflow-y-auto space-y-1 text-xs">
          ${data.members
            .map(
              (m) => `
            <div class="flex justify-between items-center p-2 rounded-lg bg-slate-50 dark:bg-slate-900">
              <span><b>${escapeHtml(m.fullname)}</b> (${escapeHtml(m.username || m.identifier)}) — <i>${m.status}</i></span>
              ${m.status === 'pending' ? `<button onclick="approveMember(${classId}, ${m.id})" class="px-2.5 py-1 bg-[#2B3BA6] text-white rounded-full">Duyệt</button>` : ''}
            </div>
          `
            )
            .join('')}
        </div>
      </div>
      <div class="pt-3 border-t dark:border-slate-700 space-y-2">
        <h4 class="font-bold text-sm">Bảng tin lớp</h4>
        <div class="flex gap-2">
          <input id="post-title" placeholder="Tiêu đề thông báo" class="flex-1 px-2.5 py-1.5 rounded-lg border text-xs dark:bg-slate-900 dark:border-slate-600" />
          <input id="post-body" placeholder="Nội dung..." class="flex-1 px-2.5 py-1.5 rounded-lg border text-xs dark:bg-slate-900 dark:border-slate-600" />
          <button onclick="createClassPost(${classId})" class="px-4 py-1.5 rounded-full bg-[#2B3BA6] text-white text-xs font-bold">Đăng</button>
        </div>
        <div class="space-y-1.5 text-xs">
          ${data.posts.map((p) => `<div class="p-2.5 rounded-lg bg-blue-50 dark:bg-blue-900/20"><b>${escapeHtml(p.title)}</b>: ${escapeHtml(p.content)}</div>`).join('')}
        </div>
      </div>
    </div>
  `);
}

async function bulkAddStudents(classId) {
  const lines = document.getElementById('bulk-names').value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!lines.length) return;
  const res = await api(`/api/classes/${classId}/students/bulk`, { method: 'POST', body: JSON.stringify({ names: lines }) });
  toast(`Đã tạo ${res.count} tài khoản học sinh!`, 'success');
  await openClassDetailModal(classId);
}

async function approveMember(classId, sid) {
  await api(`/api/classes/${classId}/members/${sid}`, { method: 'PATCH', body: JSON.stringify({ status: 'approved' }) });
  await openClassDetailModal(classId);
}

async function createClassPost(classId) {
  await api(`/api/classes/${classId}/posts`, {
    method: 'POST',
    body: JSON.stringify({ title: document.getElementById('post-title').value, content: document.getElementById('post-body').value }),
  });
  await openClassDetailModal(classId);
}

// ---------- Teacher Analytics ----------
async function openExamAnalytics(examId) {
  state.analyticsData = await api(`/api/exams/${examId}/analytics`);
  state.teacherTab = 'analytics';
  render();
}

function renderTeacherAnalytics() {
  const d = state.analyticsData;
  return `
    <div class="space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-xl font-bold">${escapeHtml(d.exam.title)}</h2>
          <p class="text-xs text-slate-500">Mã chia sẻ: ${d.exam.share_code}</p>
        </div>
        <div class="flex gap-2">
          <button onclick="window.open('/api/exams/${d.exam.id}/export-excel')" class="px-4 py-2 rounded-full bg-emerald-600 text-white text-xs font-bold">📊 Xuất Excel</button>
          <button onclick="regradeExam(${d.exam.id})" class="px-4 py-2 rounded-full bg-white dark:bg-slate-800 border dark:border-slate-700 text-xs font-bold">🔄 Chấm lại</button>
        </div>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border dark:border-slate-700"><div class="text-xs text-slate-500">Tổng lượt nộp</div><div class="text-2xl font-bold">${d.summary.total_attempts}</div></div>
        <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border dark:border-slate-700"><div class="text-xs text-slate-500">Điểm trung bình</div><div class="text-2xl font-bold text-[#2B3BA6]">${d.summary.avg_score}</div></div>
        <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border dark:border-slate-700"><div class="text-xs text-slate-500">Số bài >= 5.0</div><div class="text-2xl font-bold text-emerald-600">${d.summary.ge_5}</div></div>
        <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border dark:border-slate-700"><div class="text-xs text-slate-500">Số bài <= 1.0</div><div class="text-2xl font-bold text-red-500">${d.summary.le_1}</div></div>
      </div>

      <div class="grid md:grid-cols-2 gap-4">
        <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border dark:border-slate-700">
          <h4 class="font-bold text-sm mb-3">Phổ điểm (0 – 10)</h4>
          <canvas id="score-chart" height="180"></canvas>
        </div>
        <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border dark:border-slate-700">
          <h4 class="font-bold text-sm mb-3">Phân tích câu hỏi &amp; Hưởng điểm</h4>
          <div class="max-h-60 overflow-y-auto space-y-2 text-xs">
            ${d.item_analysis
              .map(
                (it) => `
              <div class="flex items-center justify-between gap-2 p-2 rounded-xl bg-slate-50 dark:bg-slate-900">
                <div class="truncate flex-1"><b>Câu ${it.index}:</b> ${escapeHtml(it.prompt)}</div>
                <span class="font-bold text-emerald-600">${it.correct_rate}% đúng</span>
                <button onclick="awardQuestion(${d.exam.id}, ${it.question_id})" class="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 font-bold">Hưởng điểm</button>
              </div>
            `
              )
              .join('')}
          </div>
        </div>
      </div>

      <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border dark:border-slate-700 overflow-x-auto">
        <h4 class="font-bold text-sm mb-3">Danh sách bài làm</h4>
        <table class="w-full text-sm text-left">
          <thead class="text-xs text-slate-500 border-b dark:border-slate-700">
            <tr><th class="py-2">Học sinh</th><th>Điểm</th><th>Thoát tab</th><th>Nộp lúc</th><th></th></tr>
          </thead>
          <tbody>
            ${d.attempts
              .map(
                (a) => `
              <tr class="border-b dark:border-slate-700/50">
                <td class="py-2.5 font-semibold">${escapeHtml(a.student_name)}</td>
                <td class="font-bold text-[#2B3BA6]">${a.total_score}</td>
                <td>${a.tab_violations > 0 ? `<span class="text-red-500 font-bold">${a.tab_violations} lần</span>` : '0'}</td>
                <td class="text-xs text-slate-500">${a.submitted_at}</td>
                <td class="text-right"><button onclick="viewAttemptResult(${a.id})" class="px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-900/30 text-[#2B3BA6] dark:text-blue-300 text-xs font-bold">Xem &amp; Chấm</button></td>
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

function drawScoreChart() {
  const canvas = document.getElementById('score-chart');
  if (!canvas || !state.analyticsData) return;
  const dist = state.analyticsData.distribution;
  new Chart(canvas, {
    type: 'bar',
    data: {
      labels: Object.keys(dist),
      datasets: [{ label: 'Số học sinh', data: Object.values(dist), backgroundColor: '#2B3BA6', borderRadius: 6 }],
    },
    options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } } },
  });
}

async function regradeExam(examId) {
  const res = await api(`/api/exams/${examId}/regrade`, { method: 'POST' });
  toast(`Đã chấm lại ${res.regraded_attempts} bài!`, 'success');
  await openExamAnalytics(examId);
}

async function awardQuestion(examId, qid) {
  const res = await api(`/api/exams/${examId}/award-question/${qid}`, { method: 'POST' });
  toast(`Đã hưởng điểm câu hỏi cho ${res.regraded_attempts} bài!`, 'success');
  await openExamAnalytics(examId);
}

// ---------- Student Portal ----------
function switchStudentTab(tab) {
  state.studentTab = tab;
  render();
}

function renderStudent() {
  const nav = [
    { id: 'exams', icon: '📝', shortLabel: 'Đề thi' },
    { id: 'history', icon: '📈', shortLabel: 'Kết quả' },
  ];
  if (state.studentTab === 'classes') state.studentTab = 'exams';

  let body = '';
  if (state.studentTab === 'exams') {
    const q = state.searchQuery.trim().toLowerCase();
    const filtered = state.exams.filter(
      (ex) => !q || ex.title.toLowerCase().includes(q) || ex.share_code.toLowerCase().includes(q)
    );
    body = `
      <div class="space-y-5">
        <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border border-slate-200/80 dark:border-slate-700 flex flex-wrap items-center gap-3">
          <span class="text-sm font-bold">Vào nhanh bằng Mã đề:</span>
          <input id="stu-code-inp" placeholder="Nhập mã đề giáo viên gửi..." class="px-4 py-2 rounded-full border dark:bg-slate-900 dark:border-slate-600 text-xs flex-1 max-w-xs" />
          <button onclick="openShareCode(document.getElementById('stu-code-inp').value)" class="px-5 py-2 rounded-full bg-[#2B3BA6] text-white text-xs font-bold">Mở đề</button>
        </div>
        ${
          filtered.length
            ? `<div class="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                ${filtered
                  .map(
                    (ex) => `
                  <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-700 shadow-sm flex flex-col justify-between space-y-3">
                    <div>
                      <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        ex.exam_kind === 'practice' ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-[#2B3BA6]'
                      }">${ex.exam_kind === 'practice' ? 'Luyện tập từng câu' : 'Thi thử'}</span>
                      <h3 class="font-bold text-base mt-2">${escapeHtml(ex.title)}</h3>
                      <p class="text-xs text-slate-500 mt-1">${escapeHtml(ex.subject || 'Chung')} · ${ex.question_count} câu · ${
                      ex.duration_minutes > 0 ? ex.duration_minutes + ' phút' : 'Tự do'
                    }</p>
                      ${ex.best_score !== null && ex.best_score !== undefined ? `<p class="text-xs text-emerald-600 font-bold mt-1">Điểm cao nhất: ${ex.best_score}/10</p>` : ''}
                    </div>
                    <button onclick="openShareCode('${ex.share_code}')" class="w-full py-2.5 rounded-full bg-[#2B3BA6] text-white text-xs font-bold hover:bg-[#22307A]">Vào làm bài</button>
                  </div>
                `
                  )
                  .join('')}
              </div>`
            : `<div class="bg-white dark:bg-slate-800 p-10 rounded-2xl text-center text-sm text-slate-500 border dark:border-slate-700">Chưa có đề thi nào được giao cho bạn. Hãy nhập mã đề hoặc tham gia lớp học.</div>`
        }
      </div>
    `;
  } else if (state.studentTab === 'classes') {
    body = `
      <div class="space-y-4">
        <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border dark:border-slate-700 flex flex-wrap gap-2 items-center">
          <input id="join-cls-code" placeholder="Nhập mã lớp học..." class="px-4 py-2 rounded-full border dark:bg-slate-900 dark:border-slate-600 text-xs" />
          <button onclick="studentJoinClass()" class="px-5 py-2 rounded-full bg-emerald-600 text-white text-xs font-bold">Tham gia lớp</button>
        </div>
        <div class="grid md:grid-cols-2 gap-4">
          ${state.classes
            .map(
              (c) => `
            <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border dark:border-slate-700">
              <h4 class="font-bold text-base">${escapeHtml(c.name)}</h4>
              <p class="text-xs text-slate-500">GV: ${escapeHtml(c.teacher_name)} · Trạng thái: ${c.member_status}</p>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `;
  } else {
    body = `
      <div class="bg-white dark:bg-slate-800 p-4 rounded-2xl border dark:border-slate-700 overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="text-xs text-slate-500 border-b dark:border-slate-700"><tr><th class="py-2.5">Đề thi</th><th>Điểm</th><th>Nộp lúc</th><th></th></tr></thead>
          <tbody>
            ${state.myAttempts
              .map(
                (a) => `
              <tr class="border-b dark:border-slate-700/50">
                <td class="py-2.5 font-semibold">${escapeHtml(a.exam_title)}</td>
                <td class="font-bold text-[#2B3BA6]">${a.status === 'in_progress' ? 'Đang làm' : a.total_score + '/10'}</td>
                <td class="text-xs text-slate-500">${a.submitted_at || a.started_at}</td>
                <td class="text-right"><button onclick="viewAttemptResult(${a.id})" class="px-3 py-1 rounded-full bg-blue-50 dark:bg-blue-900/30 text-[#2B3BA6] dark:text-blue-300 text-xs font-bold">Xem chi tiết</button></td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  return renderWorkspaceShell(nav, state.studentTab, 'switchStudentTab', body);
}

async function studentJoinClass() {
  const code = document.getElementById('join-cls-code').value.trim();
  if (!code) return;
  try {
    await api('/api/classes/join', { method: 'POST', body: JSON.stringify({ join_code: code }) });
    toast('Đã tham gia lớp thành công!', 'success');
    await loadStudentData();
    render();
  } catch (e) {
    toast(e.message, 'error');
  }
}

function openJoinByLinkModal() {
  openModal(`
    <div class="space-y-4">
      <div class="flex justify-between items-center border-b dark:border-slate-700 pb-2.5">
        <h3 class="font-bold text-lg">🔗 Vào bài kiểm tra / ôn tập nhanh</h3>
        <button onclick="closeModal()" class="text-xs font-bold text-slate-500">✕</button>
      </div>
      <p class="text-xs text-slate-500">Dán toàn bộ đường dẫn (Link) giáo viên gửi hoặc nhập trực tiếp Mã đề:</p>
      <div class="flex gap-2">
        <input id="join-link-input" type="text" placeholder="Ví dụ: http://127.0.0.1:8000/?code=abc123 hoặc abc123" class="flex-1 h-11 px-3.5 rounded-xl border dark:bg-slate-900 dark:border-slate-600 text-sm focus:outline-none focus:border-[#2B3BA6]" />
        <button type="button" onclick="pasteLinkAndOpen()" class="px-4 h-11 rounded-xl bg-slate-100 dark:bg-slate-700 text-xs font-bold hover:text-[#2B3BA6]" title="Dán từ bộ nhớ tạm">📋 Dán</button>
      </div>
      <div class="flex justify-end gap-2">
        <button onclick="closeModal()" class="px-4 py-2 rounded-full border dark:border-slate-700 text-xs font-bold">Đóng</button>
        <button onclick="const v=document.getElementById('join-link-input').value; closeModal(); openShareCode(v)" class="px-6 py-2 rounded-full bg-[#2B3BA6] text-white text-xs font-bold shadow">🚀 Vào làm bài</button>
      </div>
    </div>
  `);
  setTimeout(() => document.getElementById('join-link-input')?.focus(), 50);
}

async function pasteLinkAndOpen() {
  try {
    const text = await navigator.clipboard.readText();
    if (text) {
      document.getElementById('join-link-input').value = text.trim();
    }
  } catch {
    toast('Vui lòng bấm Ctrl+V vào ô nhập link', 'info');
  }
}

// ---------- Exam Lobby, Exam Room & Practice Mode ----------
async function openShareCode(rawInput) {
  let code = (rawInput || '').trim();
  if (!code) return toast('Vui lòng nhập mã đề hoặc dán link bài kiểm tra', 'error');
  if (code.includes('code=')) {
    try {
      const u = new URL(code.startsWith('http') ? code : 'http://x/' + code);
      code = u.searchParams.get('code') || code;
    } catch {
      const m = code.match(/[?&]code=([^&#]+)/);
      if (m) code = m[1];
    }
  } else if (code.includes('/')) {
    code = code.split('/').filter(Boolean).pop();
  }
  try {
    const res = await api(`/api/exams/share/${encodeURIComponent(code.trim())}`);
    state.shareExamMeta = res.exam;
    state.view = 'exam_lobby';
    render();
  } catch (e) {
    toast(e.message, 'error');
  }
}

function renderExamLobby() {
  const ex = state.shareExamMeta;
  return `
    <div class="min-h-screen flex flex-col bg-[#F3F5F9] dark:bg-slate-900">
      ${renderAuthHeader()}
      <div class="flex-1 flex items-center justify-center p-4">
        <div class="bg-white dark:bg-slate-800 p-8 rounded-2xl shadow-auth border border-slate-100 dark:border-slate-700 w-full max-w-lg space-y-4">
          <h2 class="text-2xl font-bold">${escapeHtml(ex.title)}</h2>
          <div class="text-sm text-slate-500 space-y-1">
            <p>👨‍🏫 Giáo viên: <b>${escapeHtml(ex.teacher_name)}</b></p>
            <p>📚 Môn: ${escapeHtml(ex.subject || 'Chung')} · Số câu: <b>${ex.question_count}</b></p>
            <p>⏱️ Thời gian thi thử: <b>${ex.duration_minutes > 0 ? ex.duration_minutes + ' phút' : 'Không giới hạn'}</b></p>
            ${ex.anti_cheat_tab ? '<p class="text-amber-600 text-xs">⚠️ Chế độ Thi thử có bật giám sát chuyển tab.</p>' : ''}
          </div>
          <div class="space-y-2 pt-1">
            <div class="text-xs font-bold text-slate-500 uppercase">Chọn chế độ làm bài</div>
            <div class="grid grid-cols-2 gap-2.5">
              <button type="button" onclick="state.lobbyMode='exam'; render()" class="p-3 rounded-xl border-2 text-left transition ${state.lobbyMode === 'exam' ? 'border-[#2B3BA6] bg-blue-50/70 dark:bg-blue-900/20' : 'border-slate-200 dark:border-slate-700'}">
                <div class="font-bold text-sm">📝 Thi thử</div>
                <div class="text-[11px] text-slate-500">Tính giờ, nộp xong mới chấm</div>
              </button>
              <button type="button" onclick="state.lobbyMode='practice'; render()" class="p-3 rounded-xl border-2 text-left transition ${state.lobbyMode === 'practice' ? 'border-emerald-600 bg-emerald-50/70 dark:bg-emerald-900/20' : 'border-slate-200 dark:border-slate-700'}">
                <div class="font-bold text-sm">🎯 Ôn tập</div>
                <div class="text-[11px] text-slate-500">Làm từng câu, biết Đ/S &amp; giải thích ngay</div>
              </button>
            </div>
          </div>
          <form onsubmit="handleStartAttempt(event)" class="space-y-3 pt-1">
            ${
              !state.user
                ? `<input id="lobby-guest" required placeholder="Nhập họ và tên của bạn" class="w-full h-11 px-3.5 rounded-xl border dark:bg-slate-900 dark:border-slate-600 text-sm" />`
                : ''
            }
            ${
              ex.has_password
                ? `<input id="lobby-pass" type="password" required placeholder="Nhập mật khẩu đề thi" class="w-full h-11 px-3.5 rounded-xl border dark:bg-slate-900 dark:border-slate-600 text-sm" />`
                : ''
            }
            <button type="submit" class="w-full h-11 rounded-full ${state.lobbyMode === 'practice' ? 'bg-emerald-600 hover:bg-emerald-700' : 'bg-[#2B3BA6] hover:bg-[#22307A]'} text-white font-bold text-sm shadow">
              🚀 Bắt đầu ${state.lobbyMode === 'practice' ? 'Ôn tập' : 'Làm bài'}
            </button>
          </form>
        </div>
      </div>
    </div>
  `;
}

async function handleStartAttempt(e) {
  e.preventDefault();
  try {
    const res = await api(`/api/exams/${state.shareExamMeta.share_code}/start`, {
      method: 'POST',
      body: JSON.stringify({
        guest_name: document.getElementById('lobby-guest')?.value || '',
        password: document.getElementById('lobby-pass')?.value || '',
        mode_override: state.lobbyMode,
      }),
    });
    state.activeSession = res;
    state.practiceIdx = 0;
    state.practiceViewMode = 'single';
    state.practiceFeedbackMap = {};
    state.view = 'exam_room';
    startExamTimer();
    attachAntiCheat();
    render();
  } catch (e) {
    toast(e.message, 'error');
  }
}

function startExamTimer() {
  if (state.activeTimer) clearInterval(state.activeTimer);
  const mins = state.activeSession?.exam?.duration_minutes || 0;
  if (mins <= 0) {
    state.secondsLeft = 0;
    return;
  }
  state.secondsLeft = mins * 60;
  state.activeTimer = setInterval(() => {
    state.secondsLeft -= 1;
    const el = document.getElementById('exam-countdown');
    if (el) {
      const m = Math.floor(Math.max(0, state.secondsLeft) / 60);
      const s = Math.max(0, state.secondsLeft) % 60;
      el.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    if (state.secondsLeft <= 0) {
      clearInterval(state.activeTimer);
      toast('Hết giờ làm bài! Hệ thống đang tự động nộp bài.', 'warn');
      submitCurrentAttempt(true);
    }
  }, 1000);
}

function attachAntiCheat() {
  document.onvisibilitychange = () => {
    if (state.view !== 'exam_room' || !state.activeSession?.exam?.anti_cheat_tab || state.tabPauseForUpload) return;
    if (document.hidden) {
      state.tabGraceTimer = setTimeout(() => {
        api(`/api/attempts/${state.activeSession.attempt_id}/anti-cheat`, {
          method: 'POST',
          body: JSON.stringify({ event: 'tab_switch', detail: 'Rời khỏi màn hình thi > 5 giây' }),
        }).catch(() => {});
        state.activeSession.tab_violations = (state.activeSession.tab_violations || 0) + 1;
        toast('Cảnh báo: Bạn vừa rời màn hình làm bài quá 5 giây!', 'warn');
      }, 5000);
    } else if (state.tabGraceTimer) {
      clearTimeout(state.tabGraceTimer);
      state.tabGraceTimer = null;
    }
  };
}

function renderExamRoom() {
  const ses = state.activeSession;
  const ex = ses.exam;
  const isPractice = ex.exam_kind === 'practice';
  const showAll = !isPractice || state.practiceViewMode === 'all';
  const questions = showAll ? ses.questions : [ses.questions[state.practiceIdx]];
  const blockCopy = ex.block_copy_paste ? 'no-select' : '';

  return `
    <header class="bg-white dark:bg-slate-800 border-b dark:border-slate-700 sticky top-0 z-30 shadow-sm">
      <div class="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
        <div class="font-bold truncate max-w-md">${escapeHtml(ex.title)}</div>
        <div class="flex items-center gap-2.5">
          ${
            isPractice
              ? `<div class="inline-flex rounded-full bg-slate-100 dark:bg-slate-900 p-0.5 text-xs font-bold">
                  <button onclick="state.practiceViewMode='single'; render()" class="px-3 py-1 rounded-full transition ${state.practiceViewMode === 'single' ? 'bg-white dark:bg-slate-700 text-emerald-600 shadow-sm' : 'text-slate-500'}">1 câu một</button>
                  <button onclick="state.practiceViewMode='all'; render()" class="px-3 py-1 rounded-full transition ${state.practiceViewMode === 'all' ? 'bg-white dark:bg-slate-700 text-emerald-600 shadow-sm' : 'text-slate-500'}">Toàn bộ</button>
                </div>`
              : ''
          }
          ${
            ex.duration_minutes > 0
              ? `<span id="exam-countdown" class="px-3 py-1 rounded-full bg-red-50 dark:bg-red-900/30 text-red-600 font-mono font-bold text-sm">${String(
                  Math.floor(state.secondsLeft / 60)
                ).padStart(2, '0')}:${String(state.secondsLeft % 60).padStart(2, '0')}</span>`
              : ''
          }
          <button onclick="submitCurrentAttempt(false)" class="px-5 py-1.5 rounded-full bg-[#2B3BA6] text-white text-xs font-bold hover:bg-[#22307A]">Nộp bài</button>
        </div>
      </div>
    </header>
    <div class="max-w-7xl mx-auto px-4 py-6 w-full grid lg:grid-cols-4 gap-6 ${blockCopy}" ${ex.block_copy_paste ? 'oncopy="return false" onpaste="return false"' : ''}>
      <div class="lg:col-span-3 space-y-5">
        ${questions.map((q) => renderExamQuestionCard(q, isPractice)).join('')}
        ${
          isPractice && state.practiceViewMode === 'single'
            ? `<div class="flex justify-between pt-2">
                <button ${state.practiceIdx === 0 ? 'disabled' : ''} onclick="state.practiceIdx--; render()" class="px-4 py-2 rounded-full border dark:border-slate-700 text-xs font-bold disabled:opacity-40">← Câu trước</button>
                <button onclick="checkPracticeCurrent(${questions[0].id})" class="px-6 py-2 rounded-full bg-emerald-600 text-white text-xs font-bold">✅ Kiểm tra đáp án</button>
                <button ${state.practiceIdx >= ses.questions.length - 1 ? 'disabled' : ''} onclick="state.practiceIdx++; render()" class="px-4 py-2 rounded-full border dark:border-slate-700 text-xs font-bold disabled:opacity-40">Câu tiếp →</button>
              </div>`
            : ''
        }
      </div>
      <aside class="bg-white dark:bg-slate-800 p-4 rounded-2xl border dark:border-slate-700 h-fit max-h-[82vh] flex flex-col sticky top-20 space-y-3 shadow-sm overflow-hidden">
        <div class="flex items-center justify-between shrink-0">
          <span class="font-bold text-sm">Bảng câu hỏi (${ses.questions.length})</span>
          <span class="text-[11px] font-bold px-2 py-0.5 rounded-full ${isPractice ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-[#2B3BA6]'}">${isPractice ? 'Ôn tập' : 'Thi thử'}</span>
        </div>
        <div class="grid grid-cols-5 gap-1.5 overflow-y-auto pr-1">
          ${ses.questions
            .map((q, i) => {
              const answered = q.saved_answer !== null && q.saved_answer !== undefined && q.saved_answer !== '' && !(Array.isArray(q.saved_answer) && q.saved_answer.length === 0);
              const fb = state.practiceFeedbackMap[q.id];
              const active = isPractice && state.practiceViewMode === 'single' && i === state.practiceIdx;
              let colorCls = 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700';
              if (fb) {
                colorCls = fb.is_correct ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-red-500 text-white border-red-500';
              } else if (answered) {
                colorCls = 'bg-[#2B3BA6] text-white border-[#2B3BA6]';
              }
              return `<button id="qnav_${q.id}" onclick="${
                isPractice && state.practiceViewMode === 'single'
                  ? `state.practiceIdx=${i}; render()`
                  : `document.getElementById('qcard_${q.id}').scrollIntoView({behavior:'smooth', block:'center'})`
              }" class="h-8 rounded-lg text-xs font-bold border transition ${
                active ? 'ring-2 ring-emerald-500 ' : ''
              }${colorCls}">${q.display_index}</button>`;
            })
            .join('')}
        </div>
      </aside>
    </div>
  `;
}

function renderExamQuestionCard(q, isPractice) {
  const typeBadges = {
    single_choice: 'Trắc nghiệm 1 đáp án',
    multi_choice: 'Chọn nhiều đáp án',
    true_false: 'Đúng / Sai (THPT 2025)',
    short_answer: 'Trả lời ngắn',
    essay: 'Tự luận',
  };
  let inputHtml = '';
  if (q.q_type === 'single_choice') {
    inputHtml = q.options
      .map((opt, idx) => {
        const checked =
          q.saved_answer !== null &&
          q.saved_answer !== undefined &&
          q.saved_answer !== '' &&
          Number(q.saved_answer) === opt.orig_index;
        return `
        <label class="flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
          checked ? 'border-[#2B3BA6] bg-blue-50/70 dark:bg-blue-900/20' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/40'
        }">
          <input type="radio" name="ans_${q.id}" ${checked ? 'checked' : ''} onchange="saveQuestionAnswer(${q.id}, ${opt.orig_index})" class="mt-1" />
          <span><b>${String.fromCharCode(65 + idx)}.</b> ${renderRichText(opt.text)}</span>
        </label>
      `;
      })
      .join('');
  } else if (q.q_type === 'multi_choice') {
    const arr = Array.isArray(q.saved_answer) ? q.saved_answer : [];
    inputHtml = q.options
      .map((opt, idx) => {
        const checked = arr.includes(opt.orig_index);
        return `
        <label class="flex items-start gap-3 p-3 rounded-xl border cursor-pointer ${
          checked ? 'border-[#2B3BA6] bg-blue-50/70 dark:bg-blue-900/20' : 'border-slate-200 dark:border-slate-700'
        }">
          <input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleMultiAnswer(${q.id}, ${opt.orig_index}, this.checked)" class="mt-1" />
          <span><b>${String.fromCharCode(65 + idx)}.</b> ${renderRichText(opt.text)}</span>
        </label>
      `;
      })
      .join('');
  } else if (q.q_type === 'true_false') {
    const tf = q.saved_answer || {};
    inputHtml = q.options
      .map((opt, idx) => {
        const val = tf[String(opt.orig_index)];
        return `
        <div class="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
          <span><b>${String.fromCharCode(97 + idx)})</b> ${renderRichText(opt.text)}</span>
          <div class="flex gap-2 shrink-0 text-xs font-bold">
            <button type="button" onclick="setTfAnswer(${q.id}, ${opt.orig_index}, true)" class="px-3 py-1 rounded-full border ${val === true ? 'bg-emerald-600 text-white border-emerald-600' : 'dark:border-slate-600'}">Đúng</button>
            <button type="button" onclick="setTfAnswer(${q.id}, ${opt.orig_index}, false)" class="px-3 py-1 rounded-full border ${val === false ? 'bg-red-600 text-white border-red-600' : 'dark:border-slate-600'}">Sai</button>
          </div>
        </div>
      `;
      })
      .join('');
  } else if (q.q_type === 'short_answer') {
    inputHtml = `<input value="${escapeHtml(q.saved_answer || '')}" oninput="saveQuestionAnswer(${q.id}, this.value)" placeholder="Nhập câu trả lời của bạn..." class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900" />`;
  } else if (q.q_type === 'essay') {
    inputHtml = `
      <textarea rows="4" oninput="saveQuestionAnswer(${q.id}, this.value)" placeholder="Nhập bài làm tự luận..." class="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-900">${escapeHtml(
        q.saved_answer || ''
      )}</textarea>
      <div class="flex items-center gap-3 mt-2">
        <label class="px-3.5 py-1.5 rounded-full bg-slate-100 dark:bg-slate-700 text-xs font-bold cursor-pointer">
          📎 Đính kèm ảnh / PDF bài làm
          <input type="file" class="hidden" onclick="state.tabPauseForUpload=true" onchange="uploadEssayFile(${q.id}, this)" />
        </label>
        <span class="text-xs text-slate-500">${(q.essay_files || []).map((f) => escapeHtml(f.name)).join(', ')}</span>
      </div>
    `;
  }

  let feedbackHtml = '';
  const fb = isPractice ? state.practiceFeedbackMap[q.id] : null;
  if (isPractice && fb) {
    let rightLabel = '';
    if (q.q_type === 'single_choice' && fb.correct_answer !== null && fb.correct_answer !== undefined) {
      const optIdx = q.options.findIndex((o) => o.orig_index === Number(fb.correct_answer));
      if (optIdx >= 0) rightLabel = `Đáp án đúng: <b>${String.fromCharCode(65 + optIdx)}</b>`;
    } else if (q.q_type === 'short_answer' && fb.correct_answer) {
      rightLabel = `Đáp án đúng: <b>${escapeHtml(Array.isArray(fb.correct_answer) ? fb.correct_answer.join(' | ') : fb.correct_answer)}</b>`;
    }
    feedbackHtml = `
      <div class="mt-3 p-3.5 rounded-xl border ${fb.is_correct ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-900/20 dark:border-emerald-800 dark:text-emerald-300' : 'bg-red-50 border-red-200 text-red-800 dark:bg-red-900/20 dark:border-red-800 dark:text-red-300'} text-sm space-y-1">
        <div class="font-bold">${fb.is_correct ? '🎉 Chính xác!' : '❌ Chưa chính xác'} (${fb.earned_points}/${fb.max_points} điểm) ${rightLabel ? `· ${rightLabel}` : ''}</div>
        ${fb.explanation ? `<div class="text-xs pt-1"><b>Giải thích:</b> ${renderRichText(fb.explanation)}</div>` : ''}
      </div>
    `;
  }

  return `
    <div id="qcard_${q.id}" class="bg-white dark:bg-slate-800 p-5 rounded-2xl border border-slate-200/80 dark:border-slate-700 space-y-3 shadow-sm">
      <div class="flex items-center justify-between gap-2">
        ${q.group_title ? `<div class="text-xs font-bold uppercase text-[#2B3BA6] dark:text-blue-400">${escapeHtml(q.group_title)}</div>` : '<span></span>'}
        <div class="flex items-center gap-2">
          ${isPractice && q.q_type !== 'single_choice' && q.q_type !== 'essay' ? `<button type="button" onclick="checkPracticeCurrent(${q.id})" class="px-3 py-0.5 rounded-full bg-emerald-600 text-white text-[11px] font-bold">Kiểm tra câu này</button>` : ''}
          <span class="px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-[11px] font-bold text-slate-500 dark:text-slate-300">${typeBadges[q.q_type] || q.q_type}</span>
        </div>
      </div>
      ${q.group_passage ? `<div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 text-sm border dark:border-slate-700">${renderRichText(q.group_passage)}</div>` : ''}
      <div class="font-bold text-base">Câu ${q.display_index}. ${renderRichText(q.prompt)}</div>
      <div class="space-y-2">${inputHtml}</div>
      ${feedbackHtml}
    </div>
  `;
}

async function saveQuestionAnswer(qid, ans) {
  const q = state.activeSession.questions.find((x) => x.id === qid);
  if (q) q.saved_answer = ans;
  const navBtn = document.getElementById(`qnav_${qid}`);
  if (navBtn) {
    const hasAns = ans !== null && ans !== undefined && ans !== '' && !(Array.isArray(ans) && ans.length === 0);
    navBtn.classList.toggle('bg-[#2B3BA6]', hasAns);
    navBtn.classList.toggle('text-white', hasAns);
    navBtn.classList.toggle('border-[#2B3BA6]', hasAns);
  }
  if (state.activeSession?.is_guest_temp) {
    if (state.activeSession?.exam?.exam_kind === 'practice' && q?.q_type === 'single_choice') {
      await checkPracticeCurrent(qid);
    }
    return;
  }
  if (state.activeSession?.exam?.exam_kind === 'practice' && q?.q_type === 'single_choice') {
    await checkPracticeCurrent(qid);
    return;
  }
  await api(`/api/attempts/${state.activeSession.attempt_id}/save-answer`, {
    method: 'POST',
    body: JSON.stringify({ question_id: qid, answer: ans }),
  });
}

function toggleMultiAnswer(qid, origIdx, checked) {
  const q = state.activeSession.questions.find((x) => x.id === qid);
  let arr = Array.isArray(q.saved_answer) ? [...q.saved_answer] : [];
  if (checked && !arr.includes(origIdx)) arr.push(origIdx);
  if (!checked) arr = arr.filter((x) => x !== origIdx);
  saveQuestionAnswer(qid, arr);
}

function setTfAnswer(qid, origIdx, val) {
  const q = state.activeSession.questions.find((x) => x.id === qid);
  const tf = { ...(q.saved_answer || {}) };
  tf[String(origIdx)] = val;
  saveQuestionAnswer(qid, tf);
  render();
}

async function uploadEssayFile(qid, inputEl) {
  state.tabPauseForUpload = false;
  if (!inputEl.files.length) return;
  const fd = new FormData();
  fd.append('question_id', qid);
  fd.append('file', inputEl.files[0]);
  const res = await api(`/api/attempts/${state.activeSession.attempt_id}/upload-essay`, { method: 'POST', body: fd });
  const q = state.activeSession.questions.find((x) => x.id === qid);
  if (q) q.essay_files = [...(q.essay_files || []), res];
  toast('Đã tải file bài làm lên!', 'success');
  render();
}

function _gradeLocalQuestion(q, uAns) {
  const pts = Number(q.points || 1.0);
  const cAns = q._correct_answer;
  if (q.q_type === 'essay' || uAns === null || uAns === undefined || uAns === '' || (Array.isArray(uAns) && !uAns.length)) return 0;
  if (q.q_type === 'single_choice') return Number(uAns) === Number(cAns) ? pts : 0;
  if (q.q_type === 'multi_choice') {
    if (!Array.isArray(uAns) || !Array.isArray(cAns)) return 0;
    const uS = new Set(uAns.map(Number));
    const cS = new Set(cAns.map(Number));
    return uS.size === cS.size && [...cS].every((x) => uS.has(x)) ? pts : 0;
  }
  if (q.q_type === 'true_false') {
    if (!uAns || !cAns) return 0;
    const keys = Object.keys(cAns);
    let ok = 0;
    keys.forEach((k) => {
      if (k in uAns && Boolean(uAns[k]) === Boolean(cAns[k])) ok++;
    });
    if (ok === 0) return 0;
    const pct = [10, 25, 50, 100][Math.min(ok, 4) - 1] || 0;
    return Math.round(pts * (pct / 100) * 1000) / 1000;
  }
  if (q.q_type === 'short_answer') {
    const uStr = String(uAns).trim().toLowerCase();
    const valid = Array.isArray(cAns) ? cAns.map((a) => String(a).trim().toLowerCase()) : [String(cAns).trim().toLowerCase()];
    return valid.includes(uStr) ? pts : 0;
  }
  return 0;
}

function openGuestCreator() {
  initBlankEditor();
  state.editor.is_guest_temp = true;
  state.editor.title = 'Đề ôn tập tạm thời';
  state.view = 'guest_editor';
  render();
}

function renderGuestEditor() {
  return `
    <div class="h-screen overflow-hidden flex flex-col bg-[#F4F6FA] dark:bg-slate-900">
      <div class="shrink-0 bg-white dark:bg-slate-800 border-b dark:border-slate-700 px-4 h-12 flex items-center justify-between">
        <div class="flex items-center gap-3">
          <div class="cursor-pointer" onclick="state.editor=null; state.view='landing'; render()">${azotaLogo(false)}</div>
          <span class="px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 text-[11px] font-bold">Chế độ Khách · Soạn &amp; Làm tạm thời (Không lưu CSDL)</span>
        </div>
        <button onclick="toggleDarkMode()" class="px-3 py-1 rounded-full border dark:border-slate-700 text-xs font-semibold">${state.darkMode ? '☀️ Sáng' : '🌙 Tối'}</button>
      </div>
      <div class="flex-1 min-h-0 p-4 overflow-hidden">
        ${renderExamCreator()}
      </div>
    </div>
  `;
}

function startGuestEditorSession(kind) {
  const ed = state.editor;
  if (!ed?.questions?.length) return toast('Đề chưa có câu hỏi nào', 'error');
  let qs = ed.questions.map((q, idx) => {
    const grp = q.group_index !== null && q.group_index !== undefined ? ed.groups?.[q.group_index] : null;
    let opts = (q.options || []).map((t, oi) => ({ orig_index: oi, text: t }));
    if (ed.shuffle_options && (q.q_type === 'single_choice' || q.q_type === 'multi_choice')) {
      opts = [...opts].sort(() => Math.random() - 0.5);
    }
    return {
      id: idx + 1,
      display_index: idx + 1,
      q_type: q.q_type,
      prompt: q.prompt,
      options: opts,
      points: q.points || 1.0,
      group_id: q.group_index,
      group_title: grp?.title || '',
      group_passage: grp?.passage || '',
      saved_answer: null,
      essay_files: [],
      _correct_answer: q.answer,
      _explanation: q.explanation || '',
    };
  });
  if (ed.shuffle_questions) {
    qs = [...qs].sort(() => Math.random() - 0.5).map((q, i) => ({ ...q, display_index: i + 1 }));
  }
  state.activeSession = {
    is_guest_temp: true,
    attempt_id: 0,
    tab_violations: 0,
    exam: {
      id: 0,
      title: ed.title || 'Đề ôn tập tạm thời',
      subject: ed.subject || 'Chung',
      exam_kind: kind,
      duration_minutes: kind === 'practice' ? 0 : Number(ed.duration_minutes || 30),
      anti_cheat_tab: false,
      block_copy_paste: Boolean(ed.block_copy_paste),
    },
    questions: qs,
  };
  state.practiceIdx = 0;
  state.practiceViewMode = 'single';
  state.practiceFeedbackMap = {};
  state.view = 'exam_room';
  startExamTimer();
  render();
}

async function checkPracticeCurrent(qid) {
  const q = state.activeSession.questions.find((x) => x.id === qid);
  if (state.activeSession?.is_guest_temp) {
    const earned = _gradeLocalQuestion(q, q.saved_answer);
    const maxPts = Number(q.points || 1.0);
    state.practiceFeedbackMap[qid] = {
      is_correct: earned >= maxPts && maxPts > 0,
      earned_points: earned,
      max_points: maxPts,
      correct_answer: q._correct_answer,
      explanation: q._explanation,
    };
    render();
    return;
  }
  const res = await api(`/api/attempts/${state.activeSession.attempt_id}/check-question`, {
    method: 'POST',
    body: JSON.stringify({ question_id: qid, answer: q.saved_answer }),
  });
  state.practiceFeedbackMap[qid] = res;
  render();
}

async function submitCurrentAttempt(auto = false) {
  if (!auto && !confirm('Bạn chắc chắn muốn nộp bài?')) return;
  if (state.activeTimer) clearInterval(state.activeTimer);
  document.onvisibilitychange = null;
  if (state.activeSession?.is_guest_temp) {
    const qs = state.activeSession.questions;
    let earnedSum = 0;
    let maxSum = 0;
    const items = qs.map((q) => {
      const pts = Number(q.points || 1.0);
      const earned = _gradeLocalQuestion(q, q.saved_answer);
      earnedSum += earned;
      maxSum += pts;
      return {
        id: q.id,
        display_index: q.display_index,
        q_type: q.q_type,
        prompt: q.prompt,
        options: q.options.map((o) => o.text),
        user_answer: q.saved_answer,
        earned_points: earned,
        max_points: pts,
        is_correct: earned >= pts && pts > 0,
        correct_answer: q._correct_answer,
        explanation: q._explanation,
        essay_files: [],
      };
    });
    state.resultData = {
      attempt: {
        id: 0,
        student_name: 'Khách (Tạm thời)',
        status: 'graded',
        submitted_at: new Date().toLocaleTimeString('vi-VN'),
        tab_violations: 0,
        total_score: maxSum > 0 ? Math.round((earnedSum / maxSum) * 1000) / 100 : 0,
      },
      exam: { title: state.activeSession.exam.title },
      items,
    };
    state.view = 'result';
    toast('Đã chấm điểm xong (chế độ tạm thời, không lưu CSDL)!', 'success');
    render();
    return;
  }
  const res = await api(`/api/attempts/${state.activeSession.attempt_id}/submit`, { method: 'POST' });
  toast('Đã nộp bài thành công!', 'success');
  if (res.computer_lab_mode && state.user) {
    await api('/api/auth/logout', { method: 'POST' });
    state.user = null;
  }
  await viewAttemptResult(state.activeSession.attempt_id);
}

// ---------- Result & Teacher Essay Grading ----------
async function viewAttemptResult(attemptId) {
  state.resultData = await api(`/api/attempts/${attemptId}/result`);
  state.view = 'result';
  render();
}

function renderResult() {
  const d = state.resultData;
  const att = d.attempt;
  const isTeacher = state.user?.role === 'teacher';

  return `
    <div class="min-h-screen flex flex-col bg-[#F3F5F9] dark:bg-slate-900">
      ${renderAuthHeader()}
      <div class="max-w-4xl mx-auto px-4 py-6 w-full space-y-5">
        <div class="bg-white dark:bg-slate-800 p-6 rounded-2xl border dark:border-slate-700 flex flex-wrap items-center justify-between gap-4 shadow-sm">
          <div>
            <h2 class="text-xl font-bold">${escapeHtml(d.exam.title)}</h2>
            <p class="text-sm text-slate-500">Thí sinh: <b>${escapeHtml(att.student_name)}</b> · Nộp lúc: ${att.submitted_at || '-'}</p>
            ${att.tab_violations > 0 ? `<p class="text-xs text-red-500 font-bold mt-1">⚠️ Số lần thoát màn hình: ${att.tab_violations}</p>` : ''}
          </div>
          <div class="text-right">
            <div class="text-xs text-slate-500">Tổng điểm</div>
            <div class="text-3xl font-extrabold text-[#2B3BA6] dark:text-blue-400">${att.total_score !== null ? att.total_score + ' / 10' : 'Đang ẩn'}</div>
          </div>
        </div>

        <div class="space-y-4">
          ${d.items
            .map(
              (it) => `
            <div class="bg-white dark:bg-slate-800 p-5 rounded-2xl border ${
              it.is_correct === true ? 'border-emerald-300 dark:border-emerald-800' : it.is_correct === false ? 'border-red-300 dark:border-red-800' : 'dark:border-slate-700'
            } space-y-2 shadow-sm">
              <div class="flex justify-between items-center text-xs">
                <span class="font-bold">Câu ${it.display_index} (${it.q_type})</span>
                ${it.earned_points !== null ? `<span class="font-bold">${it.earned_points}/${it.max_points} đ</span>` : ''}
              </div>
              <div class="font-bold">${renderRichText(it.prompt)}</div>
              <div class="text-xs text-slate-500">Bài làm: <b>${escapeHtml(JSON.stringify(it.user_answer))}</b></div>
              ${
                it.essay_files?.length
                  ? `<div class="text-xs">File đính kèm: ${it.essay_files.map((f) => `<a href="${f.url}" target="_blank" class="text-[#2B3BA6] underline mr-2">${escapeHtml(f.name)}</a>`).join('')}</div>`
                  : ''
              }
              ${it.correct_answer !== null ? `<div class="text-xs text-emerald-600 font-bold">Đáp án đúng: ${escapeHtml(JSON.stringify(it.correct_answer))}</div>` : ''}
              ${it.explanation ? `<div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 text-xs"><b>Lời giải:</b> ${renderRichText(it.explanation)}</div>` : ''}
              ${
                isTeacher && it.q_type === 'essay'
                  ? `<div class="pt-2 flex items-center gap-2">
                      <label class="text-xs font-bold">Chấm điểm tự luận:</label>
                      <input id="essay_sc_${it.id}" type="number" step="0.25" min="0" max="${it.max_points}" value="${it.earned_points || 0}" class="w-20 px-2 py-1 rounded-lg border text-xs dark:bg-slate-900" />
                      <button onclick="saveEssayGrade(${att.id}, ${it.id})" class="px-3 py-1 rounded-full bg-[#2B3BA6] text-white text-xs font-bold">Lưu điểm</button>
                    </div>`
                  : ''
              }
            </div>
          `
            )
            .join('')}
        </div>
        <div class="flex justify-center">
          <button onclick="goHome()" class="px-6 py-2.5 rounded-full bg-[#2B3BA6] text-white text-xs font-bold">Quay về trang chính</button>
        </div>
      </div>
    </div>
  `;
}

async function saveEssayGrade(attemptId, qid) {
  const val = Number(document.getElementById(`essay_sc_${qid}`).value || 0);
  await api(`/api/attempts/${attemptId}/grade-essay`, {
    method: 'POST',
    body: JSON.stringify({ essay_scores: { [String(qid)]: val }, teacher_comment: '' }),
  });
  toast('Đã lưu điểm tự luận!', 'success');
  await viewAttemptResult(attemptId);
}

// ---------- Main Render ----------
function render() {
  const root = document.getElementById('app');
  if (state.view === 'landing') root.innerHTML = renderLanding();
  else if (state.view === 'login') root.innerHTML = renderLogin();
  else if (state.view === 'register') root.innerHTML = renderRegister();
  else if (state.view === 'forgot') root.innerHTML = renderForgot();
  else if (state.view === 'teacher') root.innerHTML = renderTeacher();
  else if (state.view === 'student') root.innerHTML = renderStudent();
  else if (state.view === 'guest_editor') root.innerHTML = renderGuestEditor();
  else if (state.view === 'exam_lobby') root.innerHTML = renderExamLobby();
  else if (state.view === 'exam_room') root.innerHTML = renderExamRoom();
  else if (state.view === 'result') root.innerHTML = renderResult();

  renderMath();
  if (state.view === 'teacher' && state.teacherTab === 'analytics') drawScoreChart();
}

init();
