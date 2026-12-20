// /pemerintah/tata-kelola: council proposals from fixed templates, automatic explanations, emergency pause.
import { defineMessages } from '../../core.ts'

export default defineMessages({
  en: {
    'pemerintah.governance.metaTitle': 'Governance',
    'pemerintah.governance.label': 'Government · Kemdikti',
    'pemerintah.governance.title': 'Governance',
    'pemerintah.governance.lead':
      'One Kemdikti superadmin holds the council that manages the rules of the ELISE network. Every change is proposed from a fixed template with a written reason, is recorded on the ELISE network, and takes effect only after a waiting period, so campuses and the public see it first.',
    'pemerintah.governance.readOnly': 'Read only',
    'pemerintah.governance.publicPage': 'Public page',
    'pemerintah.governance.readOnlyBanner':
      'Only the Kemdikti superadmin can propose, approve, run or pause. Your account sees the same content as the public page.',
    'pemerintah.governance.new.title': 'New proposal',
    'pemerintah.governance.new.lead':
      'Templates only. A proposal goes straight into its waiting period, because the superadmin approves it when proposing.',
    'pemerintah.governance.suspended': '{name} (suspended)',
    'pemerintah.governance.pause.title': 'Emergency pause',
    'pemerintah.governance.pause.lead':
      'Stops all recording at once (reports, diplomas, student ID cards, documents, payments) for {window}. A fingerprint of the reason is recorded too.',
    'pemerintah.governance.pause.submit': 'Pause now',
    'pemerintah.governance.pause.pending': 'Pausing…',
    'pemerintah.governance.reasonLabel': 'Reason (required, made public)',
    'pemerintah.governance.list.title': 'Proposals',
    'pemerintah.governance.list.open': {
      one: '{count} proposal is still open. Every proposal stays on record, including cancelled ones.',
      other: '{count} proposals are still open. Every proposal stays on record, including cancelled ones.',
    },
    'pemerintah.governance.list.none': 'No open proposals.',
    'pemerintah.governance.pauseHistory': 'Pause history',
    'pemerintah.governance.step.approve': 'Approve',
    'pemerintah.governance.step.cancel': 'Cancel',
    'pemerintah.governance.step.hold': 'Hold (withdraw approval)',
    'pemerintah.governance.step.holdShort': 'Hold',
    'pemerintah.governance.step.execute': 'Run',
    'pemerintah.governance.step.pending': 'Recording…',
    'pemerintah.governance.explain.submit': 'Write automatic explanation',
    'pemerintah.governance.explain.pending': 'Writing…',
    'pemerintah.governance.form.submit': 'Submit proposal',
    'pemerintah.governance.form.template': 'Template',
    'pemerintah.governance.form.program': 'Study program',
    'pemerintah.governance.form.newProgram': 'New program code',
    'pemerintah.governance.form.newProgramHint':
      'CAMPUSCODE/LEVEL-NAME in capitals, e.g. KSC/S1-STATISTIKA. It cannot be changed once registered.',
    'pemerintah.governance.form.account.registerProgram': 'Key address of the new program’s campus',
    'pemerintah.governance.form.account.rotateIssuer': 'New key address',
    'pemerintah.governance.form.account.bank': 'Partner bank address',
    'pemerintah.governance.form.account.funder': 'Funder address',
    'pemerintah.governance.form.account.other': 'Address',
    'pemerintah.governance.form.accountHintCampus':
      'The public address (0x…) of a key the campus creates and holds itself. Its private key is never sent to ELISE.',
    'pemerintah.governance.form.accountHint': 'The institution’s digital wallet address (0x…), not a personal one.',
    'pemerintah.governance.form.pauseDays': 'Pause length (days, counted from when it runs)',
    'pemerintah.governance.form.validityDays': 'Maximum validity (days)',
    'pemerintah.governance.form.reasonHint':
      'This text appears on the Transparency page, and its fingerprint is recorded on the ELISE network. The proposal takes effect only after a waiting period of {delay}.',
    'pemerintah.governance.error.notAllowed': 'Only the Kemdikti superadmin can propose, approve, run or pause.',
    'pemerintah.governance.error.pickTemplate': 'Choose one of the proposal templates.',
    'pemerintah.governance.error.notFound': 'Proposal not found on the ELISE network.',
    'pemerintah.governance.error.unknownStep': 'Unknown proposal or step.',
    'pemerintah.governance.done.proposed':
      'Proposal #{id} is recorded on the ELISE network with a fingerprint of its reason. The waiting period has started before it can run.',
    'pemerintah.governance.done.proposedNoExplanation':
      'Proposal #{id} is recorded on the ELISE network with a fingerprint of its reason. The waiting period has started before it can run. The automatic explanation is not saved yet ({note}).',
    'pemerintah.governance.error.explanation': 'The explanation is not saved yet: {note}',
    'pemerintah.governance.done.explained': 'The automatic explanation of proposal #{id} is saved and published.',
    'pemerintah.governance.done.step.approve': 'Proposal #{id} approved.',
    'pemerintah.governance.done.step.revokeApproval': 'Proposal #{id} put on hold.',
    'pemerintah.governance.done.step.execute': 'Proposal #{id} has run.',
    'pemerintah.governance.done.step.cancel': 'Proposal #{id} cancelled.',
    'pemerintah.governance.done.nowState': '{done} It is now: {state}.',
    'pemerintah.governance.state.PENDING': 'awaiting approval',
    'pemerintah.governance.state.QUEUED': 'waiting period running',
    'pemerintah.governance.state.READY': 'ready to run',
    'pemerintah.governance.state.EXECUTED': 'in effect',
    'pemerintah.governance.state.CANCELLED': 'cancelled',
    'pemerintah.governance.done.paused':
      'All recording is stopped. The pause ends by itself, or earlier through an “End the recording pause” proposal.',
    'pemerintah.governance.template.registerProgram.title': 'Register a new study program',
    'pemerintah.governance.template.registerProgram.description':
      'The new program is recorded on the ELISE network with its campus key address. Once the proposal runs, that campus can send semester reports, issue diplomas and student ID cards, and record documents with its own key. The program code cannot be changed once registered.',
    'pemerintah.governance.template.rotateIssuer.title': 'Replace a campus key',
    'pemerintah.governance.template.rotateIssuer.description':
      'The program’s old key immediately stops recording anything (reports, diplomas, student ID cards, documents, payment books), and the new key takes its place. Reports still awaiting the PDDikti check must be sent again with the new key.',
    'pemerintah.governance.template.suspendIssuer.title': 'Suspend a campus key',
    'pemerintah.governance.template.suspendIssuer.description':
      'The program cannot record anything until the council sets a new key. Existing records stay.',
    'pemerintah.governance.template.grantBank.title': 'Allow a new partner bank to record payments',
    'pemerintah.governance.template.grantBank.description':
      'The new partner bank may record student payments (tuition (UKT) and other fees) on the ELISE network.',
    'pemerintah.governance.template.revokeBank.title': 'Stop a partner bank from recording payments',
    'pemerintah.governance.template.revokeBank.description':
      'The bank can no longer record new payments on the ELISE network. Its earlier records stay.',
    'pemerintah.governance.template.grantFunder.title': 'Allow a new funder to pay out scholarships',
    'pemerintah.governance.template.grantFunder.description':
      'The new funder (a regional government or a foundation) may create scholarship funds and approve recipients on the ELISE network.',
    'pemerintah.governance.template.revokeFunder.title': 'Stop a funder from paying out scholarships',
    'pemerintah.governance.template.revokeFunder.description':
      'The funder can no longer create funds or approve new recipients. Payouts already recorded stay.',
    'pemerintah.governance.template.setCardMaxValidity.title': 'Change the maximum student ID card validity',
    'pemerintah.governance.template.setCardMaxValidity.description':
      'How long a digital student ID card (KTM) can stay valid, counted from when its semester report is verified (30–1460 days).',
    'pemerintah.governance.template.unpause.title': 'End the recording pause',
    'pemerintah.governance.template.unpause.description':
      'All recording (reports, diplomas, student ID cards, documents, payments) runs again.',
    'pemerintah.governance.template.pauseUntil.title': 'Extend the recording pause',
    'pemerintah.governance.template.pauseUntil.description':
      'Stop all recording until a number of days after this proposal runs (1–60 days), for example during a long incident.',
  },
  id: {
    'pemerintah.governance.metaTitle': 'Tata kelola',
    'pemerintah.governance.label': 'Pemerintah · Kemdikti',
    'pemerintah.governance.title': 'Tata kelola',
    'pemerintah.governance.lead':
      'Satu superadmin Kemdikti memegang dewan yang mengelola aturan jaringan ELISE. Setiap perubahan diusulkan dari templat tetap dengan alasan tertulis, tercatat di jaringan ELISE, dan baru berlaku setelah masa tunggu, sehingga kampus dan publik melihatnya lebih dulu.',
    'pemerintah.governance.readOnly': 'Hanya baca',
    'pemerintah.governance.publicPage': 'Halaman publik',
    'pemerintah.governance.readOnlyBanner':
      'Hanya superadmin Kemdikti yang dapat mengusulkan, menyetujui, menjalankan, atau menjeda. Akun Anda melihat isi yang sama dengan halaman publik.',
    'pemerintah.governance.new.title': 'Usulan baru',
    'pemerintah.governance.new.lead':
      'Hanya dari templat; usulan langsung masuk masa tunggu karena superadmin menyetujuinya saat mengusulkan.',
    'pemerintah.governance.suspended': '{name} (dibekukan)',
    'pemerintah.governance.pause.title': 'Jeda darurat',
    'pemerintah.governance.pause.lead':
      'Menghentikan semua pencatatan seketika (laporan, ijazah, KTM, dokumen, pembayaran) selama {window}. Sidik jari alasannya ikut tercatat.',
    'pemerintah.governance.pause.submit': 'Jeda sekarang',
    'pemerintah.governance.pause.pending': 'Menjeda…',
    'pemerintah.governance.reasonLabel': 'Alasan (wajib, dipublikasikan)',
    'pemerintah.governance.list.title': 'Usulan',
    'pemerintah.governance.list.open': {
      one: '{count} usulan masih terbuka. Semua usulan, juga yang dibatalkan, tetap tercatat.',
      other: '{count} usulan masih terbuka. Semua usulan, juga yang dibatalkan, tetap tercatat.',
    },
    'pemerintah.governance.list.none': 'Tidak ada usulan terbuka.',
    'pemerintah.governance.pauseHistory': 'Riwayat jeda',
    'pemerintah.governance.step.approve': 'Setujui',
    'pemerintah.governance.step.cancel': 'Batalkan',
    'pemerintah.governance.step.hold': 'Tahan (tarik persetujuan)',
    'pemerintah.governance.step.holdShort': 'Tahan',
    'pemerintah.governance.step.execute': 'Jalankan',
    'pemerintah.governance.step.pending': 'Mencatat…',
    'pemerintah.governance.explain.submit': 'Buat penjelasan otomatis',
    'pemerintah.governance.explain.pending': 'Menyusun…',
    'pemerintah.governance.form.submit': 'Ajukan usulan',
    'pemerintah.governance.form.template': 'Templat',
    'pemerintah.governance.form.program': 'Prodi',
    'pemerintah.governance.form.newProgram': 'Kode prodi baru',
    'pemerintah.governance.form.newProgramHint':
      'KODEKAMPUS/JENJANG-NAMA, huruf besar, mis. KSC/S1-STATISTIKA. Tidak bisa diganti setelah terdaftar.',
    'pemerintah.governance.form.account.registerProgram': 'Alamat kunci kampus prodi baru',
    'pemerintah.governance.form.account.rotateIssuer': 'Alamat kunci baru',
    'pemerintah.governance.form.account.bank': 'Alamat bank mitra',
    'pemerintah.governance.form.account.funder': 'Alamat pemberi dana',
    'pemerintah.governance.form.account.other': 'Alamat',
    'pemerintah.governance.form.accountHintCampus':
      'Alamat publik (0x…) kunci yang dibuat dan dipegang kampus itu sendiri. Kunci privatnya tidak pernah dikirim ke ELISE.',
    'pemerintah.governance.form.accountHint': 'Alamat dompet digital (0x…) milik lembaga, bukan pribadi.',
    'pemerintah.governance.form.pauseDays': 'Lama jeda (hari, dihitung dari saat dijalankan)',
    'pemerintah.governance.form.validityDays': 'Masa berlaku maksimum (hari)',
    'pemerintah.governance.form.reasonHint':
      'Teks ini tampil di halaman Transparansi; sidik jarinya tercatat di jaringan ELISE. Usulan baru berlaku setelah masa tunggu {delay}.',
    'pemerintah.governance.error.notAllowed': 'Hanya superadmin Kemdikti yang dapat mengusulkan, menyetujui, menjalankan, atau menjeda.',
    'pemerintah.governance.error.pickTemplate': 'Pilih salah satu templat usulan.',
    'pemerintah.governance.error.notFound': 'Usulan tidak ditemukan di jaringan ELISE.',
    'pemerintah.governance.error.unknownStep': 'Usulan atau langkah tidak dikenal.',
    'pemerintah.governance.done.proposed':
      'Usulan #{id} tercatat di jaringan ELISE bersama sidik jari alasannya; masa tunggu berjalan sebelum bisa dijalankan.',
    'pemerintah.governance.done.proposedNoExplanation':
      'Usulan #{id} tercatat di jaringan ELISE bersama sidik jari alasannya; masa tunggu berjalan sebelum bisa dijalankan. Penjelasan otomatis belum tersimpan ({note}).',
    'pemerintah.governance.error.explanation': 'Penjelasan belum tersimpan: {note}',
    'pemerintah.governance.done.explained': 'Penjelasan otomatis usulan #{id} tersimpan dan dipublikasikan.',
    'pemerintah.governance.done.step.approve': 'Usulan #{id} disetujui.',
    'pemerintah.governance.done.step.revokeApproval': 'Usulan #{id} ditahan.',
    'pemerintah.governance.done.step.execute': 'Usulan #{id} dijalankan.',
    'pemerintah.governance.done.step.cancel': 'Usulan #{id} dibatalkan.',
    'pemerintah.governance.done.nowState': '{done} Sekarang: {state}.',
    'pemerintah.governance.state.PENDING': 'menunggu persetujuan',
    'pemerintah.governance.state.QUEUED': 'masa tunggu berjalan',
    'pemerintah.governance.state.READY': 'siap dijalankan',
    'pemerintah.governance.state.EXECUTED': 'sudah berlaku',
    'pemerintah.governance.state.CANCELLED': 'dibatalkan',
    'pemerintah.governance.done.paused':
      'Semua pencatatan dihentikan. Jeda berakhir sendiri, atau dicabut lebih awal lewat usulan "Akhiri jeda pencatatan".',
    'pemerintah.governance.template.registerProgram.title': 'Daftarkan prodi baru',
    'pemerintah.governance.template.registerProgram.description':
      'Prodi baru tercatat di jaringan ELISE bersama alamat kunci kampusnya. Setelah usulan dijalankan, kampus itu bisa mengirim laporan semester, menerbitkan ijazah dan KTM, dan mencatat dokumen dengan kuncinya sendiri. Kode prodi tidak bisa diganti setelah terdaftar.',
    'pemerintah.governance.template.rotateIssuer.title': 'Ganti kunci kampus',
    'pemerintah.governance.template.rotateIssuer.description':
      'Kunci lama prodi langsung tidak bisa mencatat apa pun lagi (laporan, ijazah, KTM, dokumen, buku bayar); kunci baru menggantikannya. Laporan yang masih menunggu pemeriksaan PDDikti harus dikirim ulang dengan kunci baru.',
    'pemerintah.governance.template.suspendIssuer.title': 'Bekukan kunci kampus',
    'pemerintah.governance.template.suspendIssuer.description':
      'Prodi tidak bisa mencatat apa pun sampai dewan memasang kunci baru. Catatan yang sudah ada tetap tersimpan.',
    'pemerintah.governance.template.grantBank.title': 'Izinkan bank mitra baru mencatat pembayaran',
    'pemerintah.governance.template.grantBank.description':
      'Bank mitra baru boleh mencatat pembayaran mahasiswa (UKT dan biaya lain) di jaringan ELISE.',
    'pemerintah.governance.template.revokeBank.title': 'Hentikan bank mitra mencatat pembayaran',
    'pemerintah.governance.template.revokeBank.description':
      'Bank itu tidak bisa lagi mencatat pembayaran baru di jaringan ELISE; catatan lamanya tetap tersimpan.',
    'pemerintah.governance.template.grantFunder.title': 'Izinkan pemberi dana baru menyalurkan beasiswa',
    'pemerintah.governance.template.grantFunder.description':
      'Pemberi dana baru (pemda, yayasan) boleh membuat dana beasiswa dan menyetujui penerimanya di jaringan ELISE.',
    'pemerintah.governance.template.revokeFunder.title': 'Hentikan pemberi dana menyalurkan beasiswa',
    'pemerintah.governance.template.revokeFunder.description':
      'Pemberi dana itu tidak bisa lagi membuat dana atau menyetujui penerima baru; pencairan yang sudah tercatat tetap tersimpan.',
    'pemerintah.governance.template.setCardMaxValidity.title': 'Ubah masa berlaku maksimum KTM',
    'pemerintah.governance.template.setCardMaxValidity.description':
      'Batas masa berlaku KTM digital, dihitung dari saat laporan semester dasarnya terverifikasi (30–1460 hari).',
    'pemerintah.governance.template.unpause.title': 'Akhiri jeda pencatatan',
    'pemerintah.governance.template.unpause.description': 'Semua pencatatan (laporan, ijazah, KTM, dokumen, pembayaran) berjalan lagi.',
    'pemerintah.governance.template.pauseUntil.title': 'Perpanjang jeda pencatatan',
    'pemerintah.governance.template.pauseUntil.description':
      'Hentikan semua pencatatan sampai sejumlah hari setelah usulan ini dijalankan (1–60 hari), misalnya selama insiden panjang.',
  },
})
