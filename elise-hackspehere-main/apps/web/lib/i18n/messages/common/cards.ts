// Student ID card (KTM) badges shared by several personas. Card states themselves come from CARD_STATE in
// @elise/credentials/labels; these are the portal-only photo states.
import { defineMessages } from '../../core.ts'

export default defineMessages({
  en: {
    'common.cards.photoState.pending': 'Awaiting approval',
    'common.cards.photoState.approved': 'Approved',
    'common.cards.photoState.rejected': 'Rejected',
    'common.cards.photoState.superseded': 'Replaced',
    'common.cards.photo.choose': 'Choose photo',
    'common.cards.photo.adjust': 'Adjust the crop below',
    'common.cards.photo.types': 'JPEG or PNG',
    'common.cards.photo.preview': '3 × 4 ID photo preview',
    'common.cards.photo.zoom': 'Zoom',
    'common.cards.photo.moveX': 'Move left–right',
    'common.cards.photo.moveY': 'Move up–down',
    'common.cards.photo.tip':
      'Face clearly visible, plain background. Only the 3 × 4 crop (600 × 800 pixels) is sent, not the original photo.',
    'common.cards.photo.submit': 'Send to the program',
    'common.cards.photo.sending': 'Sending…',
    'common.cards.photo.error.type': 'Choose a JPEG or PNG photo.',
    'common.cards.photo.error.large': 'The original photo is over 15 MB; choose a smaller one.',
    'common.cards.photo.error.small': 'The photo is too small (at least 240 × 320 pixels).',
    'common.cards.photo.error.unreadable': 'This file cannot be opened as an image.',
    'common.cards.photo.error.none': 'Choose a photo first.',
    'common.cards.photo.error.crop': 'This browser cannot crop images.',
    'common.cards.photo.error.make': 'The photo could not be made in this browser.',
  },
  id: {
    'common.cards.photoState.pending': 'Menunggu persetujuan',
    'common.cards.photoState.approved': 'Disetujui',
    'common.cards.photoState.rejected': 'Ditolak',
    'common.cards.photoState.superseded': 'Diganti foto lain',
    'common.cards.photo.choose': 'Pilih foto',
    'common.cards.photo.adjust': 'Atur potongan di bawah',
    'common.cards.photo.types': 'JPEG atau PNG',
    'common.cards.photo.preview': 'Pratinjau pas foto 3 × 4',
    'common.cards.photo.zoom': 'Perbesar',
    'common.cards.photo.moveX': 'Geser kiri–kanan',
    'common.cards.photo.moveY': 'Geser atas–bawah',
    'common.cards.photo.tip':
      'Wajah terlihat jelas, latar polos. Yang dikirim hanya potongan 3 × 4 (600 × 800 piksel), bukan foto aslinya.',
    'common.cards.photo.submit': 'Kirim ke prodi',
    'common.cards.photo.sending': 'Mengirim…',
    'common.cards.photo.error.type': 'Pilih foto JPEG atau PNG.',
    'common.cards.photo.error.large': 'Foto asli lebih dari 15 MB; pilih yang lebih kecil.',
    'common.cards.photo.error.small': 'Foto terlalu kecil (minimal 240 × 320 piksel).',
    'common.cards.photo.error.unreadable': 'Berkas ini tidak bisa dibuka sebagai gambar.',
    'common.cards.photo.error.none': 'Pilih foto dulu.',
    'common.cards.photo.error.crop': 'Browser ini tidak bisa memotong gambar.',
    'common.cards.photo.error.make': 'Foto tidak bisa dibuat di browser ini.',
  },
})
