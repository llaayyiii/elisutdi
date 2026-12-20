// Fixed remediation templates per vulnerability family: the answer when AI is off or its draft fails a check, and the
// reference candidates and retest text the model is given. Written by people, never by the model; examples show the
// safe pattern only.
import type { ExampleLanguage, RemediationReference, VulnFamily } from '@elise/ai-guard'

export type CodeLang = 'php' | 'javascript' | 'python'
export type ServerLang = 'nginx' | 'apache'
type Example = { language: ExampleLanguage; code: string }
type Step = { action: string; detail: string; example?: Partial<Record<CodeLang | ServerLang, Example>> | Example }

export type FamilyTemplate = {
  title: string
  risk: string
  steps: Step[]
  verify: string
  retest: string
  references: RemediationReference[]
}

const cwe = (n: number, label: string): RemediationReference => ({
  label: `CWE-${n}: ${label}`,
  url: `https://cwe.mitre.org/data/definitions/${n}.html`,
})
const sheet = (name: string, label: string): RemediationReference => ({
  label: `OWASP Cheat Sheet: ${label}`,
  url: `https://cheatsheetseries.owasp.org/cheatsheets/${name}.html`,
})

const php = (code: string): Example => ({ language: 'php', code })
const js = (code: string): Example => ({ language: 'javascript', code })
const py = (code: string): Example => ({ language: 'python', code })
const nginx = (code: string): Example => ({ language: 'nginx', code })
const apache = (code: string): Example => ({ language: 'apache', code })

const COOKIE_FLAGS = {
  php: php(`session_set_cookie_params([
    'secure' => true,
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();`),
  javascript: js(`app.use(session({
  secret: process.env.SESSION_SECRET,
  cookie: { secure: true, httpOnly: true, sameSite: 'lax' },
}))`),
  python: py(`# settings.py (Django)
SESSION_COOKIE_SECURE = True
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SECURE = True`),
}

const SECURITY_HEADERS = {
  nginx: nginx(`add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Content-Security-Policy "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'" always;`),
  apache: apache(`Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"
Header always set X-Content-Type-Options "nosniff"
Header always set Referrer-Policy "strict-origin-when-cross-origin"
Header always set Content-Security-Policy "default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"`),
}

export const TEMPLATES: Record<VulnFamily, FamilyTemplate> = {
  sqli: {
    title: 'Perbaiki injeksi SQL',
    risk: 'Penyerang bisa menyisipkan perintah SQL lewat parameter atau isian sehingga database menjalankan kueri yang tidak dimaksud. Akibatnya data mahasiswa, nilai, atau akun bisa dibaca, diubah, atau dihapus tanpa izin.',
    steps: [
      {
        action: 'Ganti kueri yang menyambung teks dengan kueri berparameter',
        detail:
          'Cari setiap kueri yang disusun dengan menyambung input (parameter URL, isian formulir, header, cookie). Pakai prepared statement atau parameter binding agar input selalu diperlakukan sebagai data, bukan bagian perintah SQL.',
        example: {
          php: php(`$stmt = $pdo->prepare('SELECT * FROM mahasiswa WHERE nim = ?');
$stmt->execute([$_GET['nim']]);
$row = $stmt->fetch();`),
          javascript: js(`const [rows] = await pool.execute('SELECT * FROM mahasiswa WHERE nim = ?', [req.query.nim])`),
          python: py(`cur.execute("SELECT * FROM mahasiswa WHERE nim = %s", (nim,))`),
        },
      },
      {
        action: 'Validasi input sesuai jenisnya',
        detail:
          'Tolak nilai yang tidak sesuai format: ID harus angka, kode prodi harus cocok pola, tanggal harus tanggal. Nama kolom atau arah urutan (ORDER BY) tidak bisa diparameterkan, jadi pilih dari daftar nilai yang diizinkan.',
        example: {
          php: php(`$allowed = ['nama', 'nim', 'angkatan'];
$sort = in_array($_GET['sort'] ?? '', $allowed, true) ? $_GET['sort'] : 'nim';`),
          javascript: js(`const allowed = new Set(['nama', 'nim', 'angkatan'])
const sort = allowed.has(req.query.sort) ? req.query.sort : 'nim'`),
          python: py(`ALLOWED = {"nama", "nim", "angkatan"}
sort = request.args.get("sort") if request.args.get("sort") in ALLOWED else "nim"`),
        },
      },
      {
        action: 'Batasi hak akun database yang dipakai aplikasi',
        detail:
          'Akun aplikasi hanya boleh membaca dan menulis tabel yang diperlukan; jangan memakai root atau pemilik skema. Injeksi yang lolos pun tidak bisa menghapus tabel atau membaca tabel lain.',
        example: {
          language: 'sql',
          code: `CREATE USER 'siakad_app'@'10.0.0.%' IDENTIFIED BY '<dari pengelola rahasia>';
GRANT SELECT, INSERT, UPDATE ON siakad.mahasiswa TO 'siakad_app'@'10.0.0.%';`,
        },
      },
      {
        action: 'Sembunyikan pesan galat database dari pengguna',
        detail:
          'Tampilkan pesan umum ke pengguna dan simpan detail galat di log server. Pesan galat SQL yang tampil di halaman memudahkan penyerang menyusun serangan berikutnya.',
      },
      {
        action: 'Periksa log untuk tanda penyalahgunaan',
        detail:
          'Telusuri log akses dan log database sejak celah ini mungkin ada untuk mencari kueri ganjil atau pengambilan data massal. Bila ada tanda kebocoran, jalankan prosedur insiden instansi dan ganti kredensial yang mungkin terbaca.',
      },
    ],
    verify:
      'Uji parameter yang disebut di temuan dengan input berisi tanda kutip dan karakter khusus di lingkungan uji: aplikasi harus menolaknya atau memperlakukannya sebagai teks biasa tanpa galat SQL. Tinjau kode untuk memastikan tidak ada lagi kueri yang disusun dengan penyambungan teks, lalu minta pemindaian ulang ELISE.',
    retest:
      'Pemindaian ulang ELISE mengirim lagi permintaan dari bukti temuan dengan variasi muatan injeksi SQL pada parameter yang sama, lalu memeriksa bahwa jawaban tidak lagi berubah karena muatan itu (tanpa galat SQL, tanpa beda isi atau waktu).',
    references: [
      cwe(89, 'SQL Injection'),
      sheet('SQL_Injection_Prevention_Cheat_Sheet', 'SQL Injection Prevention'),
      { label: 'PortSwigger Web Security Academy: SQL injection', url: 'https://portswigger.net/web-security/sql-injection' },
    ],
  },

  xss: {
    title: 'Perbaiki cross-site scripting (XSS)',
    risk: 'Penyerang bisa menyisipkan skrip yang ikut tampil di halaman dan dijalankan di peramban pengguna lain. Skrip itu dapat mencuri sesi, mengubah tampilan, atau melakukan aksi atas nama korban, misalnya admin atau dosen.',
    steps: [
      {
        action: 'Encode setiap keluaran sesuai konteksnya',
        detail:
          'Setiap data dari pengguna atau database yang ditampilkan di HTML harus di-encode. Pakai fitur escape bawaan template engine dan jangan mematikannya.',
        example: {
          php: php(`echo htmlspecialchars($nama, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');`),
          javascript: js(`// tampilkan sebagai teks, bukan HTML
el.textContent = data.nama`),
          python: py(`from markupsafe import escape
html = f"<p>{escape(nama)}</p>"`),
        },
      },
      {
        action: 'Hindari menyisipkan HTML mentah dari input',
        detail:
          'Jangan pakai innerHTML, v-html, dangerouslySetInnerHTML, {!! !!}, atau filter |safe untuk data dari pengguna. Bila isian memang boleh berisi format, bersihkan dengan pustaka sanitasi berbasis daftar izin (misalnya DOMPurify, HTML Purifier, atau bleach).',
      },
      {
        action: 'Validasi input di sisi server',
        detail:
          'Batasi panjang dan format setiap isian; tolak karakter yang tidak masuk akal untuk isian itu (misalnya tanda < pada NIM atau nomor telepon).',
      },
      {
        action: 'Pasang Content-Security-Policy',
        detail:
          'CSP membatasi sumber skrip sehingga skrip sisipan tidak ikut berjalan walau lolos encode. Mulai dengan mode report-only bila aplikasi lama banyak memakai skrip inline.',
        example: {
          nginx: nginx(
            `add_header Content-Security-Policy "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'" always;`,
          ),
          apache: apache(
            `Header always set Content-Security-Policy "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'"`,
          ),
        },
      },
      {
        action: 'Lindungi cookie sesi dengan HttpOnly dan Secure',
        detail: 'Cookie sesi yang HttpOnly tidak bisa dibaca skrip, sehingga dampak XSS yang tersisa lebih kecil.',
        example: COOKIE_FLAGS,
      },
    ],
    verify:
      'Di lingkungan uji, isi parameter atau isian yang disebut di temuan dengan teks berisi tanda < dan > lalu buka halaman yang menampilkannya: teks harus tampil apa adanya, bukan menjadi elemen HTML. Periksa header Content-Security-Policy terkirim, lalu minta pemindaian ulang ELISE.',
    retest:
      'Pemindaian ulang ELISE mengirim lagi permintaan dari bukti temuan dengan penanda XSS dan memeriksa bahwa penanda itu tampil sebagai teks yang di-encode, bukan sebagai HTML atau skrip yang aktif.',
    references: [
      cwe(79, 'Cross-site Scripting'),
      sheet('Cross_Site_Scripting_Prevention_Cheat_Sheet', 'Cross Site Scripting Prevention'),
      { label: 'MDN: Content Security Policy (CSP)', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/CSP' },
      { label: 'PortSwigger Web Security Academy: Cross-site scripting', url: 'https://portswigger.net/web-security/cross-site-scripting' },
    ],
  },

  akses: {
    title: 'Perbaiki kontrol akses (IDOR)',
    risk: 'Pengguna yang sudah masuk bisa membuka atau mengubah data milik pengguna lain hanya dengan mengganti ID di permintaan. Data pribadi, nilai, atau pembayaran orang lain bisa terbaca atau berubah tanpa izin.',
    steps: [
      {
        action: 'Periksa hak akses di server pada setiap permintaan',
        detail:
          'Sebelum mengembalikan atau mengubah data, pastikan data itu milik pengguna yang masuk atau perannya memang berhak. Pemeriksaan di tampilan (menyembunyikan tombol) tidak cukup.',
        example: {
          php: php(`$krs = Krs::where('id', $id)
    ->where('nim', auth()->user()->nim)
    ->firstOrFail(); // 404 bila bukan miliknya`),
          javascript: js(`const krs = await db.krs.findFirst({ where: { id: req.params.id, nim: req.user.nim } })
if (!krs) return res.sendStatus(404)`),
          python: py(`krs = get_object_or_404(Krs, id=krs_id, nim=request.user.nim)`),
        },
      },
      {
        action: 'Ambil identitas pengguna dari sesi, bukan dari parameter',
        detail:
          'Jangan memercayai NIM, user_id, atau peran yang dikirim di URL, isian, atau header. Ambil dari sesi atau token yang sudah diverifikasi server.',
      },
      {
        action: 'Pusatkan aturan otorisasi dan tolak secara bawaan',
        detail:
          'Taruh aturan siapa boleh apa di satu tempat (middleware atau policy) dan tolak semua akses yang tidak diizinkan secara tegas. Terapkan pada semua endpoint yang membaca atau mengubah data, termasuk API dan ekspor berkas.',
      },
      {
        action: 'Pakai ID yang sulit ditebak sebagai lapisan tambahan',
        detail: 'UUID acak menyulitkan penebakan, tetapi bukan pengganti pemeriksaan hak akses di langkah pertama.',
      },
      {
        action: 'Catat dan pantau akses yang ditolak',
        detail: 'Lonjakan jawaban 403 atau 404 dari satu akun yang mencoba banyak ID menandakan percobaan penyalahgunaan.',
      },
    ],
    verify:
      'Di lingkungan uji, masuk dengan dua akun berbeda dan coba buka data akun pertama memakai sesi akun kedua dengan mengganti ID seperti di bukti temuan: server harus menolak (403 atau 404) tanpa mengembalikan data. Ulangi untuk operasi ubah dan hapus, lalu minta pemindaian ulang ELISE.',
    retest:
      'Pemindaian ulang ELISE mengulang permintaan dari bukti temuan dengan ID objek lain atau sesi pengguna lain dan memeriksa bahwa server menolak tanpa mengembalikan data milik orang lain.',
    references: [
      cwe(639, 'Authorization Bypass Through User-Controlled Key'),
      sheet('Authorization_Cheat_Sheet', 'Authorization'),
      { label: 'OWASP Top 10: A01 Broken Access Control', url: 'https://owasp.org/Top10/A01_2021-Broken_Access_Control/' },
      { label: 'PortSwigger Web Security Academy: IDOR', url: 'https://portswigger.net/web-security/access-control/idor' },
    ],
  },

  csrf: {
    title: 'Perbaiki cross-site request forgery (CSRF)',
    risk: 'Situs lain bisa membuat peramban pengguna yang sedang masuk mengirim permintaan ke aplikasi ini tanpa sepengetahuannya. Akibatnya data bisa diubah atas nama korban, misalnya email, kata sandi, atau nilai.',
    steps: [
      {
        action: 'Wajibkan token CSRF pada setiap permintaan yang mengubah data',
        detail:
          'Buat token acak per sesi, sisipkan di setiap formulir atau header permintaan, dan tolak permintaan POST, PUT, PATCH, atau DELETE yang tokennya tidak ada atau tidak cocok. Pakai perlindungan bawaan framework bila ada.',
        example: {
          php: php(`// saat membuat formulir
$_SESSION['csrf'] ??= bin2hex(random_bytes(32));
// saat menerima permintaan
if (!hash_equals($_SESSION['csrf'] ?? '', $_POST['csrf'] ?? '')) {
    http_response_code(403);
    exit;
}`),
          javascript: js(`import { randomBytes, timingSafeEqual } from 'node:crypto'
req.session.csrf ??= randomBytes(32).toString('hex')
const sent = Buffer.from(String(req.body.csrf ?? ''))
const want = Buffer.from(req.session.csrf)
if (sent.length !== want.length || !timingSafeEqual(sent, want)) return res.sendStatus(403)`),
          python: py(`# Django: aktifkan middleware dan sisipkan token di setiap formulir
MIDDLEWARE += ["django.middleware.csrf.CsrfViewMiddleware"]
# template: <form method="post">{% csrf_token %} ...`),
        },
      },
      {
        action: 'Atur cookie sesi dengan SameSite',
        detail: 'SameSite=Lax atau Strict membuat peramban tidak mengirim cookie sesi pada sebagian besar permintaan dari situs lain.',
        example: COOKIE_FLAGS,
      },
      {
        action: 'Jangan mengubah data lewat permintaan GET',
        detail:
          'Operasi yang mengubah data hanya lewat POST, PUT, PATCH, atau DELETE, karena GET mudah dipicu dari tautan atau gambar di situs lain.',
      },
      {
        action: 'Periksa header Origin pada permintaan sensitif',
        detail: 'Untuk ganti kata sandi, ubah email, atau ubah nilai, tolak permintaan yang header Origin-nya bukan domain aplikasi ini.',
      },
    ],
    verify:
      'Di lingkungan uji, kirim permintaan pengubah data yang disebut di temuan tanpa token CSRF dan dengan token yang salah: server harus menolaknya (403). Periksa cookie sesi memakai SameSite, lalu minta pemindaian ulang ELISE.',
    retest:
      'Pemindaian ulang ELISE mengirim lagi permintaan pengubah data dari bukti temuan tanpa token CSRF dan dari origin lain, lalu memeriksa bahwa server menolaknya.',
    references: [
      cwe(352, 'Cross-Site Request Forgery'),
      sheet('Cross-Site_Request_Forgery_Prevention_Cheat_Sheet', 'Cross-Site Request Forgery Prevention'),
      { label: 'MDN: Set-Cookie (SameSite)', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Set-Cookie' },
      { label: 'PortSwigger Web Security Academy: CSRF', url: 'https://portswigger.net/web-security/csrf' },
    ],
  },

  redirect: {
    title: 'Perbaiki open redirect',
    risk: 'Aplikasi mau mengalihkan pengguna ke alamat mana pun yang ditulis di parameter. Penyerang bisa memakai tautan berdomain resmi untuk mengarahkan korban ke situs palsu, misalnya halaman login tiruan.',
    steps: [
      {
        action: 'Alihkan hanya ke tujuan dari daftar izin',
        detail: 'Ganti parameter berisi alamat lengkap dengan kunci pendek yang dipetakan di server ke path tujuan.',
        example: {
          php: php(`$tujuan = ['beranda' => '/beranda', 'krs' => '/krs', 'nilai' => '/nilai'];
header('Location: ' . ($tujuan[$_GET['ke'] ?? ''] ?? '/beranda'));`),
          javascript: js(`const tujuan = { beranda: '/beranda', krs: '/krs', nilai: '/nilai' }
res.redirect(tujuan[req.query.ke] ?? '/beranda')`),
          python: py(`TUJUAN = {"beranda": "/beranda", "krs": "/krs", "nilai": "/nilai"}
return redirect(TUJUAN.get(request.args.get("ke"), "/beranda"))`),
        },
      },
      {
        action: 'Terima hanya path internal bila daftar izin tidak memungkinkan',
        detail:
          'Tujuan harus diawali satu garis miring dan bukan // atau /\\, dan setelah diurai harus tetap ke domain aplikasi ini. Tolak skema seperti javascript: dan data:.',
        example: {
          javascript: js(`const u = new URL(String(req.query.next ?? '/'), 'https://example.com')
const aman = u.origin === 'https://example.com' && !/^\\/[\\\\/]/.test(String(req.query.next))
res.redirect(aman ? u.pathname + u.search : '/beranda')`),
        },
      },
      {
        action: 'Tampilkan halaman konfirmasi untuk tujuan di luar aplikasi',
        detail: 'Bila memang harus mengarah ke situs lain, tampilkan alamat tujuan dan minta pengguna menekan tombol lanjut.',
      },
      {
        action: 'Periksa juga pengalihan setelah login dan logout',
        detail: 'Parameter seperti next, return, redirect, atau url di halaman login dan logout sering lupa diperiksa.',
      },
    ],
    verify:
      'Di lingkungan uji, isi parameter pengalihan yang disebut di temuan dengan alamat domain lain dan dengan //domain-lain: aplikasi harus mengalihkan ke halaman bawaan, bukan ke domain itu. Setelah itu minta pemindaian ulang ELISE.',
    retest:
      'Pemindaian ulang ELISE mengulang permintaan dari bukti temuan dengan tujuan pengalihan ke domain luar dan memeriksa bahwa server tidak lagi mengalihkan ke sana.',
    references: [
      cwe(601, 'URL Redirection to Untrusted Site'),
      sheet('Unvalidated_Redirects_and_Forwards_Cheat_Sheet', 'Unvalidated Redirects and Forwards'),
      {
        label: 'PortSwigger Web Security Academy: DOM-based open redirection',
        url: 'https://portswigger.net/web-security/dom-based/open-redirection',
      },
    ],
  },

  autentikasi: {
    title: 'Perkuat autentikasi dan cegah enumerasi pengguna',
    risk: 'Jawaban aplikasi membedakan akun yang ada dan tidak ada, atau percobaan masuk tidak dibatasi. Penyerang bisa menyusun daftar akun yang valid lalu menebak kata sandinya secara otomatis.',
    steps: [
      {
        action: 'Samakan jawaban untuk akun yang ada dan tidak ada',
        detail:
          'Login gagal, lupa kata sandi, dan pendaftaran harus memberi pesan dan kode status yang sama, misalnya "NIM atau kata sandi salah" dan "Bila akun terdaftar, tautan sudah dikirim".',
      },
      {
        action: 'Samakan waktu proses login',
        detail:
          'Untuk akun yang tidak ada, tetap jalankan verifikasi hash dengan hash tiruan agar waktu jawaban tidak membocorkan keberadaan akun.',
        example: {
          php: php(`$hash = $user->password_hash ?? DUMMY_HASH; // DUMMY_HASH = password_hash('tiruan', PASSWORD_DEFAULT)
$ok = password_verify($_POST['password'], $hash) && $user !== null;`),
          javascript: js(`const hash = user?.passwordHash ?? DUMMY_HASH // hash bcrypt tiruan, dibuat sekali
const ok = (await bcrypt.compare(req.body.password, hash)) && user !== null`),
          python: py(`hash_ = user.password_hash if user else DUMMY_HASH  # hash tiruan, dibuat sekali
ok = check_password_hash(hash_, password) and user is not None`),
        },
      },
      {
        action: 'Batasi percobaan masuk per akun dan per alamat IP',
        detail:
          'Kunci sementara atau minta CAPTCHA setelah beberapa kegagalan berturut-turut, dan batasi laju permintaan ke endpoint login.',
        example: {
          nginx: nginx(`limit_req_zone $binary_remote_addr zone=login:10m rate=5r/m;
location = /login {
    limit_req zone=login burst=5 nodelay;
    proxy_pass http://127.0.0.1:8080;
}`),
        },
      },
      {
        action: 'Simpan kata sandi dengan hash yang kuat',
        detail: 'Pakai bcrypt atau Argon2 dengan salt bawaan; jangan MD5, SHA-1, atau penyimpanan teks biasa.',
        example: {
          php: php(`$hash = password_hash($password, PASSWORD_ARGON2ID);`),
          javascript: js(`const hash = await bcrypt.hash(password, 12)`),
          python: py(`from argon2 import PasswordHasher
hash_ = PasswordHasher().hash(password)`),
        },
      },
      {
        action: 'Aktifkan verifikasi dua langkah untuk akun berhak tinggi',
        detail: 'Akun admin, operator PDDikti, dan bagian keuangan sebaiknya wajib memakai kode OTP atau kunci keamanan.',
      },
    ],
    verify:
      'Di lingkungan uji, coba login dan lupa kata sandi dengan akun yang ada dan yang tidak ada: pesan, kode status, dan waktu jawabannya harus setara. Coba beberapa kali gagal berturut-turut dan pastikan percobaan berikutnya dibatasi, lalu minta pemindaian ulang ELISE.',
    retest:
      'Pemindaian ulang ELISE mengulang permintaan dari bukti temuan untuk akun yang ada dan tidak ada serta beberapa percobaan berturut-turut, lalu memeriksa bahwa jawabannya setara dan percobaan berlebih dibatasi.',
    references: [
      cwe(204, 'Observable Response Discrepancy'),
      cwe(307, 'Improper Restriction of Excessive Authentication Attempts'),
      sheet('Authentication_Cheat_Sheet', 'Authentication'),
      {
        label: 'PortSwigger Web Security Academy: Authentication vulnerabilities',
        url: 'https://portswigger.net/web-security/authentication',
      },
    ],
  },

  konfigurasi: {
    title: 'Perbaiki konfigurasi keamanan server dan aplikasi',
    risk: 'Pengaturan server atau aplikasi membuka celah yang tidak perlu, misalnya header keamanan tidak ada, versi perangkat lunak atau pesan galat terlihat, atau berkas internal bisa diakses. Celah seperti ini memudahkan penyerang menyiapkan serangan lain.',
    steps: [
      {
        action: 'Pasang header keamanan HTTP',
        detail:
          'Kirim HSTS, X-Content-Type-Options, Referrer-Policy, dan Content-Security-Policy (termasuk frame-ancestors) di semua jawaban.',
        example: SECURITY_HEADERS,
      },
      {
        action: 'Sembunyikan versi server dan pesan galat rinci',
        detail: 'Matikan tanda versi di header dan halaman galat, serta mode debug di produksi. Detail galat cukup di log server.',
        example: {
          nginx: nginx(`server_tokens off;
# php.ini: expose_php = Off, display_errors = Off
# .env Laravel: APP_DEBUG=false`),
          apache: apache(`ServerTokens Prod
ServerSignature Off
# php.ini: expose_php = Off, display_errors = Off`),
        },
      },
      {
        action: 'Tutup berkas dan direktori yang tidak untuk publik',
        detail: 'Tolak akses ke .env, .git, berkas cadangan, dan matikan daftar isi direktori.',
        example: {
          nginx: nginx(`autoindex off;
location ~ /\\.(?!well-known) { deny all; }
location ~* \\.(bak|old|sql|zip|tar\\.gz)$ { deny all; }`),
          apache: apache(`Options -Indexes
<FilesMatch "^\\.|\\.(bak|old|sql|zip)$">
    Require all denied
</FilesMatch>`),
        },
      },
      {
        action: 'Atur CORS dengan daftar origin yang jelas',
        detail: 'Jangan memantulkan Origin apa pun atau memakai * bersama kredensial; izinkan hanya origin aplikasi resmi.',
      },
      {
        action: 'Paksa HTTPS dan atur atribut cookie',
        detail: 'Alihkan semua HTTP ke HTTPS dan beri cookie sesi atribut Secure, HttpOnly, dan SameSite.',
      },
      {
        action: 'Jadikan konfigurasi aman sebagai bawaan setiap server',
        detail:
          'Simpan konfigurasi ini di repositori atau templat server dan periksa ulang setiap kali server baru dipasang atau diperbarui.',
      },
    ],
    verify:
      'Buka alamat yang disebut di temuan dan periksa header jawabannya di alat pengembang peramban: header keamanan harus ada, versi server dan pesan galat rinci tidak tampil, dan berkas internal menjawab 403 atau 404. Setelah itu minta pemindaian ulang ELISE.',
    retest:
      'Pemindaian ulang ELISE mengambil lagi alamat dari bukti temuan dan memeriksa header jawaban, informasi versi atau galat yang tampil, serta berkas atau direktori yang disebut di temuan.',
    references: [
      { label: 'OWASP Top 10: A05 Security Misconfiguration', url: 'https://owasp.org/Top10/A05_2021-Security_Misconfiguration/' },
      sheet('HTTP_Headers_Cheat_Sheet', 'HTTP Security Response Headers'),
      {
        label: 'MDN: Strict-Transport-Security',
        url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Strict-Transport-Security',
      },
    ],
  },

  umum: {
    title: 'Tindak lanjuti temuan keamanan',
    risk: 'Pemindai menemukan perilaku yang bisa disalahgunakan pada sistem ini. Besar dampaknya mengikuti tingkat keparahan temuan, jadi tinjau bukti untuk memahami bagian mana yang terdampak.',
    steps: [
      {
        action: 'Pahami temuan dari bukti',
        detail:
          'Baca ringkasan dan bukti permintaan serta jawaban HTTP, lalu ulangi perilakunya di lingkungan uji untuk menemukan komponen yang bertanggung jawab.',
      },
      {
        action: 'Perbaiki akar masalah di kode atau konfigurasi',
        detail: 'Ikuti panduan OWASP untuk kelas kerentanan ini. Hindari tambalan yang hanya memblokir contoh muatan tertentu.',
      },
      {
        action: 'Perbarui komponen yang usang',
        detail: 'Periksa versi framework, pustaka, dan server; pasang pembaruan keamanan yang tersedia.',
      },
      {
        action: 'Tambahkan uji otomatis untuk kasus ini',
        detail: 'Uji yang mengulang permintaan dari bukti mencegah masalah yang sama muncul lagi pada rilis berikutnya.',
      },
    ],
    verify:
      'Ulangi permintaan dari bukti temuan di lingkungan uji dan pastikan perilaku yang dilaporkan tidak muncul lagi, lalu minta pemindaian ulang ELISE.',
    retest: 'Pemindaian ulang ELISE mengulang permintaan dari bukti temuan dan memeriksa bahwa perilaku yang dilaporkan tidak muncul lagi.',
    references: [
      { label: 'OWASP Top 10', url: 'https://owasp.org/www-project-top-ten/' },
      { label: 'OWASP Cheat Sheet Series', url: 'https://cheatsheetseries.owasp.org/' },
      { label: 'CWE: daftar kelemahan perangkat lunak', url: 'https://cwe.mitre.org/' },
    ],
  },
}

/** The example of a step for the chosen code and server languages (a fixed example when it has only one). */
export function pickExample(step: Step, code: CodeLang, server: ServerLang): Example | null {
  const e = step.example
  if (!e) return null
  if ('code' in e && typeof e.code === 'string') return e as Example
  const byLang = e as Partial<Record<CodeLang | ServerLang, Example>>
  return byLang[code] ?? byLang[server] ?? byLang.php ?? byLang.javascript ?? byLang.python ?? byLang.nginx ?? byLang.apache ?? null
}

/** The words of a template in one language; the code examples and links are shared. */
type TemplateText = {
  title: string
  risk: string
  steps: { action: string; detail: string }[]
  verify: string
  retest: string
  /** reference labels that are not English already, by URL */
  labels?: Record<string, string>
}

/** The templates in English, step for step the same as the Indonesian ones above. */
const TEXT_EN: Record<VulnFamily, TemplateText> = {
  sqli: {
    title: 'Fix SQL injection',
    risk: 'An attacker can slip SQL commands into a parameter or form field so the database runs a query nobody intended. Student records, grades or accounts can then be read, changed or deleted without permission.',
    steps: [
      {
        action: 'Replace queries built by joining text with parameterised queries',
        detail:
          'Find every query that is built by joining input (URL parameters, form fields, headers, cookies). Use prepared statements or parameter binding so input is always treated as data, never as part of the SQL command.',
      },
      {
        action: 'Validate input by its type',
        detail:
          'Reject values in the wrong format: an ID must be a number, a program code must match its pattern, a date must be a date. Column names and sort order (ORDER BY) cannot be parameterised, so pick them from a list of allowed values.',
      },
      {
        action: "Limit the rights of the application's database account",
        detail:
          'The application account should only read and write the tables it needs; never use root or the schema owner. Even an injection that slips through then cannot drop tables or read other ones.',
      },
      {
        action: 'Hide database error messages from users',
        detail:
          'Show users a general message and keep the error details in the server log. SQL errors shown on the page make it easier for an attacker to plan the next step.',
      },
      {
        action: 'Check the logs for signs of abuse',
        detail:
          'Go through the access and database logs for the period the weakness may have existed and look for odd queries or bulk data downloads. If there are signs of a leak, follow your incident procedure and rotate any credentials that may have been read.',
      },
    ],
    verify:
      'In a test environment, send the parameter named in the finding with quotes and special characters: the application must reject them or treat them as plain text without an SQL error. Review the code to make sure no query is still built by joining text, then ask for an ELISE rescan.',
    retest:
      'The ELISE rescan sends the request from the finding again with SQL injection variations on the same parameter and checks that the response no longer changes because of them (no SQL error, no difference in content or timing).',
  },

  xss: {
    title: 'Fix cross-site scripting (XSS)',
    risk: "An attacker can insert a script that is shown on the page and runs in other users' browsers. That script can steal sessions, change what the page shows, or act on the victim's behalf, for example an admin or a lecturer.",
    steps: [
      {
        action: 'Encode every output for its context',
        detail:
          "All data from users or the database that is shown in HTML must be encoded. Use the template engine's built-in escaping and never turn it off.",
      },
      {
        action: 'Avoid inserting raw HTML from input',
        detail:
          'Do not use innerHTML, v-html, dangerouslySetInnerHTML, {!! !!} or the |safe filter for user data. If a field may contain formatting, clean it with an allow-list sanitiser (for example DOMPurify, HTML Purifier or bleach).',
      },
      {
        action: 'Validate input on the server',
        detail:
          'Limit the length and format of each field and reject characters that make no sense for it (for example a < in a student ID or a phone number).',
      },
      {
        action: 'Set a Content-Security-Policy',
        detail:
          'A CSP limits where scripts may come from, so an inserted script does not run even if it gets past encoding. Start in report-only mode if an older application uses many inline scripts.',
      },
      {
        action: 'Protect the session cookie with HttpOnly and Secure',
        detail: 'Scripts cannot read an HttpOnly session cookie, so whatever XSS remains does less harm.',
      },
    ],
    verify:
      'In a test environment, fill the parameter or field named in the finding with text containing < and >, then open the page that shows it: the text must appear as written, not become an HTML element. Check that the Content-Security-Policy header is sent, then ask for an ELISE rescan.',
    retest:
      'The ELISE rescan sends the request from the finding again with an XSS marker and checks that the marker appears as encoded text, not as active HTML or script.',
  },

  akses: {
    title: 'Fix access control (IDOR)',
    risk: "A signed-in user can open or change another user's data just by changing an ID in the request. Other people's personal data, grades or payments can be read or changed without permission.",
    steps: [
      {
        action: 'Check access rights on the server for every request',
        detail:
          'Before returning or changing data, make sure it belongs to the signed-in user or that their role is allowed to see it. Hiding a button in the interface is not enough.',
      },
      {
        action: 'Take the user identity from the session, not from parameters',
        detail:
          'Do not trust a student ID, user_id or role sent in the URL, a form field or a header. Take it from the session or a token the server has verified.',
      },
      {
        action: 'Keep authorisation rules in one place and deny by default',
        detail:
          'Put the rules on who may do what in one place (middleware or a policy) and refuse anything that is not explicitly allowed. Apply them to every endpoint that reads or changes data, including APIs and file exports.',
      },
      {
        action: 'Use hard-to-guess IDs as an extra layer',
        detail: 'Random UUIDs make guessing harder, but they do not replace the access check in the first step.',
      },
      {
        action: 'Log and watch refused access',
        detail: 'A burst of 403 or 404 responses from one account trying many IDs is a sign of attempted abuse.',
      },
    ],
    verify:
      "In a test environment, sign in with two different accounts and try to open the first account's data with the second account's session by changing the ID as in the evidence: the server must refuse (403 or 404) without returning data. Repeat for update and delete, then ask for an ELISE rescan.",
    retest:
      "The ELISE rescan repeats the request from the finding with another object ID or another user's session and checks that the server refuses without returning someone else's data.",
  },

  csrf: {
    title: 'Fix cross-site request forgery (CSRF)',
    risk: "Another site can make a signed-in user's browser send requests to this application without them knowing. Data can then be changed on the victim's behalf, for example their email, password or grades.",
    steps: [
      {
        action: 'Require a CSRF token on every request that changes data',
        detail:
          "Create a random token per session, put it in every form or request header, and refuse POST, PUT, PATCH or DELETE requests whose token is missing or wrong. Use the framework's built-in protection where there is one.",
      },
      {
        action: 'Set SameSite on the session cookie',
        detail: 'With SameSite=Lax or Strict the browser does not send the session cookie on most requests coming from other sites.',
      },
      {
        action: 'Never change data with a GET request',
        detail: 'Only change data with POST, PUT, PATCH or DELETE, because a GET is easy to trigger from a link or image on another site.',
      },
      {
        action: 'Check the Origin header on sensitive requests',
        detail: 'For password changes, email changes or grade changes, refuse requests whose Origin header is not this application.',
      },
    ],
    verify:
      'In a test environment, send the data-changing request named in the finding without a CSRF token and with a wrong one: the server must refuse it (403). Check that the session cookie uses SameSite, then ask for an ELISE rescan.',
    retest:
      'The ELISE rescan sends the data-changing request from the finding again without a CSRF token and from another origin, and checks that the server refuses it.',
  },

  redirect: {
    title: 'Fix the open redirect',
    risk: 'The application redirects users to any address written in a parameter. An attacker can use a link on the official domain to send victims to a fake site, such as a copied sign-in page.',
    steps: [
      {
        action: 'Redirect only to destinations on an allow-list',
        detail: 'Replace a parameter holding a full address with a short key that the server maps to a destination path.',
      },
      {
        action: 'Accept only internal paths when an allow-list is not possible',
        detail:
          'The destination must start with a single slash, not // or /\\, and once parsed must still point at this application. Refuse schemes such as javascript: and data:.',
      },
      {
        action: 'Show a confirmation page for destinations outside the application',
        detail: 'If a link really must lead to another site, show the destination and ask the user to press a button to continue.',
      },
      {
        action: 'Check the redirects after sign-in and sign-out too',
        detail: 'Parameters such as next, return, redirect or url on the sign-in and sign-out pages are often overlooked.',
      },
    ],
    verify:
      'In a test environment, fill the redirect parameter named in the finding with another domain and with //other-domain: the application must send you to its default page, not to that domain. Then ask for an ELISE rescan.',
    retest:
      'The ELISE rescan repeats the request from the finding with an outside domain as the redirect target and checks that the server no longer redirects there.',
  },

  autentikasi: {
    title: 'Strengthen sign-in and stop account enumeration',
    risk: 'The application answers differently for accounts that exist and accounts that do not, or sign-in attempts are not limited. An attacker can build a list of valid accounts and then guess their passwords automatically.',
    steps: [
      {
        action: 'Give the same answer for accounts that exist and those that do not',
        detail:
          'Failed sign-in, forgotten password and registration must return the same message and status code, for example "Wrong student ID or password" and "If the account exists, a link has been sent".',
      },
      {
        action: 'Make sign-in take the same time',
        detail:
          'For an account that does not exist, still verify against a dummy hash so the response time does not reveal whether the account exists.',
      },
      {
        action: 'Limit sign-in attempts per account and per IP address',
        detail: 'Lock temporarily or ask for a CAPTCHA after several failures in a row, and rate-limit the sign-in endpoint.',
      },
      {
        action: 'Store passwords with a strong hash',
        detail: 'Use bcrypt or Argon2 with their built-in salt; never MD5, SHA-1 or plain text.',
      },
      {
        action: 'Turn on two-step verification for privileged accounts',
        detail: 'Admin, PDDikti operator and finance accounts should be required to use a one-time code or a security key.',
      },
    ],
    verify:
      'In a test environment, try sign-in and forgotten password with an account that exists and one that does not: the message, status code and response time must match. Fail several times in a row and make sure further attempts are limited, then ask for an ELISE rescan.',
    retest:
      'The ELISE rescan repeats the request from the finding for an existing and a non-existing account and several attempts in a row, and checks that the answers match and excess attempts are limited.',
  },

  konfigurasi: {
    title: 'Fix the server and application security settings',
    risk: 'A server or application setting opens an unnecessary gap, for example missing security headers, visible software versions or error messages, or internal files that can be downloaded. Gaps like this make it easier to prepare other attacks.',
    steps: [
      {
        action: 'Send HTTP security headers',
        detail:
          'Send HSTS, X-Content-Type-Options, Referrer-Policy and Content-Security-Policy (including frame-ancestors) on every response.',
      },
      {
        action: 'Hide the server version and detailed error messages',
        detail:
          'Turn off version banners in headers and error pages, and debug mode in production. Error details belong in the server log.',
      },
      {
        action: 'Close files and directories that are not meant to be public',
        detail: 'Refuse access to .env, .git and backup files, and turn off directory listing.',
      },
      {
        action: 'Configure CORS with an explicit list of origins',
        detail: 'Never reflect any Origin or use * together with credentials; allow only the official application origins.',
      },
      {
        action: 'Force HTTPS and set the cookie attributes',
        detail: 'Redirect all HTTP to HTTPS and give the session cookie the Secure, HttpOnly and SameSite attributes.',
      },
      {
        action: 'Make the secure settings the default for every server',
        detail: 'Keep these settings in a repository or server template and check them again whenever a server is set up or updated.',
      },
    ],
    verify:
      "Open the address named in the finding and check its response headers in the browser's developer tools: the security headers must be there, the server version and detailed errors must not show, and internal files must answer 403 or 404. Then ask for an ELISE rescan.",
    retest:
      'The ELISE rescan fetches the address from the finding again and checks the response headers, any version or error information shown, and the files or directories named in the finding.',
  },

  umum: {
    title: 'Follow up the security finding',
    risk: 'The scanner found behaviour on this system that can be abused. How much harm it can do follows the severity of the finding, so review the evidence to understand which part is affected.',
    steps: [
      {
        action: 'Understand the finding from its evidence',
        detail:
          'Read the summary and the HTTP request and response, then reproduce the behaviour in a test environment to find the component responsible.',
      },
      {
        action: 'Fix the root cause in the code or configuration',
        detail: 'Follow the OWASP guidance for this class of weakness. Avoid patches that only block one example payload.',
      },
      {
        action: 'Update outdated components',
        detail: 'Check the versions of the framework, libraries and server, and install the security updates that are available.',
      },
      {
        action: 'Add an automated test for this case',
        detail: 'A test that repeats the request from the evidence stops the same problem from coming back in a later release.',
      },
    ],
    verify:
      'Repeat the request from the evidence in a test environment and make sure the reported behaviour no longer appears, then ask for an ELISE rescan.',
    retest: 'The ELISE rescan repeats the request from the finding and checks that the reported behaviour no longer appears.',
    labels: { 'https://cwe.mitre.org/': 'CWE: list of software weaknesses' },
  },
}

/** The templates in the reader's language: the Indonesian ones above, or the same steps and examples in English. */
export function templatesFor(locale: 'en' | 'id'): Record<VulnFamily, FamilyTemplate> {
  if (locale === 'id') return TEMPLATES
  const out = {} as Record<VulnFamily, FamilyTemplate>
  for (const family of Object.keys(TEMPLATES) as VulnFamily[]) {
    const base = TEMPLATES[family]
    const en = TEXT_EN[family]
    out[family] = {
      title: en.title,
      risk: en.risk,
      steps: base.steps.map((s, i) => ({ ...s, action: en.steps[i]?.action ?? s.action, detail: en.steps[i]?.detail ?? s.detail })),
      verify: en.verify,
      retest: en.retest,
      references: base.references.map(r => ({ ...r, label: en.labels?.[r.url] ?? r.label })),
    }
  }
  return out
}

/** Step counts per family, the same in both languages (checked by a test). */
export const TEMPLATE_TEXT_EN = TEXT_EN
