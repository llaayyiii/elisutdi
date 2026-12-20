// The student's digital wallet (demo key in the browser or a Privy embedded wallet), its card, signing problems, and
// the failures every student action shares.
import { defineMessages } from '../../core.ts'

export default defineMessages({
  en: {
    'mahasiswa.label': 'Student no. {nim}',
    'mahasiswa.denied': 'Only the student can do this, and only for themselves.',
    'mahasiswa.signFailed': 'Signing was cancelled or failed: {message}',
    'mahasiswa.wallet.notReady': 'Your digital wallet is not ready yet.',
    'mahasiswa.wallet.error.address': 'The digital wallet address is not valid.',
    'mahasiswa.wallet.error.signature': 'The signature is not valid.',
    'mahasiswa.wallet.error.expired': 'The signature has expired. Try again.',
    'mahasiswa.wallet.error.mismatch': 'The signature does not match the digital wallet address.',
    'mahasiswa.wallet.error.contexts':
      'The separate addresses for your diploma, KTM, scholarships and the rest could not be checked. Try again.',
    'mahasiswa.wallet.done': 'Digital wallet {address} is now registered to your account.',
  },
  id: {
    'mahasiswa.label': 'NIM {nim}',
    'mahasiswa.denied': 'Hanya mahasiswa yang dapat melakukan aksi ini untuk dirinya sendiri.',
    'mahasiswa.signFailed': 'Tanda tangan dibatalkan atau gagal: {message}',
    'mahasiswa.wallet.notReady': 'Dompet digital belum siap.',
    'mahasiswa.wallet.error.address': 'Alamat dompet digital tidak valid.',
    'mahasiswa.wallet.error.signature': 'Tanda tangan tidak valid.',
    'mahasiswa.wallet.error.expired': 'Tanda tangan kedaluwarsa. Coba lagi.',
    'mahasiswa.wallet.error.mismatch': 'Tanda tangan tidak cocok dengan alamat dompet digital.',
    'mahasiswa.wallet.error.contexts': 'Alamat terpisah untuk ijazah, KTM, beasiswa, dan lainnya tidak bisa diperiksa. Coba lagi.',
    'mahasiswa.wallet.done': 'Dompet digital {address} terdaftar di akun Anda.',
  },
})
