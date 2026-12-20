// /mahasiswa/ijazah and /mahasiswa/ktm: "Prove I'm the holder", answering a checker's one-time request with the key of
// the diploma or card address; and the holder column on /mahasiswa/akses.
import { defineMessages } from '../../core.ts'

export default defineMessages({
  en: {
    'mahasiswa.holder.title': 'Prove you’re the holder',
    'mahasiswa.holder.lead.diploma':
      'A link alone can be shown by anyone who has it. When a checker asks, sign their one-time request with your diploma’s address: they then know the person presenting it is you.',
    'mahasiswa.holder.lead.card':
      'A link alone can be shown by anyone who has it. When a checker asks, sign their one-time request with your student card’s address: they then know the person presenting it is you.',
    'mahasiswa.holder.input': 'Request code from the checker',
    'mahasiswa.holder.inputHint': 'Paste the code they show you (ELISE-HC1.…), or scan their QR code with your phone camera.',
    'mahasiswa.holder.read': 'Read request',
    'mahasiswa.holder.who.site': '{name} (website)',
    'mahasiswa.holder.who.api': '{name} (through the ELISE verification API)',
    'mahasiswa.holder.asking': '<b>{who}</b> asks you to prove you hold <b>{what}</b>.',
    'mahasiswa.holder.what.diploma': 'diploma #{id}',
    'mahasiswa.holder.what.card': 'student card (KTM) #{id}',
    'mahasiswa.holder.validity': 'Requested {from}, valid until {until}.',
    'mahasiswa.holder.sends':
      'Signing shares nothing new: no grades, no NIM. It only shows that you hold the address the {what} is recorded to. Nothing is written on-chain.',
    'mahasiswa.holder.caution': 'Sign only if you are with this checker now or gave them the link yourself.',
    'mahasiswa.holder.sign': 'Sign and create answer',
    'mahasiswa.holder.signing': 'Signing…',
    'mahasiswa.holder.cancel': 'Cancel',
    'mahasiswa.holder.answer.title': 'Your answer',
    'mahasiswa.holder.answer.hint': 'Give this back to {who}: show the QR code or send the code. It works once, until {until}.',
    'mahasiswa.holder.answer.copy': 'Copy answer',
    'mahasiswa.holder.answer.qrAlt': 'QR code of your holder answer',
    'mahasiswa.holder.answer.another': 'Answer another request',
    'mahasiswa.holder.refuse.unreadable': 'This is not an ELISE holder request, or it was cut off when copied.',
    'mahasiswa.holder.refuse.notHeld': 'This request is for a credential you don’t hold here. Nothing was signed.',
    'mahasiswa.holder.refuse.holderChanged':
      'This request names a different holder address than the one your credential is recorded to. Nothing was signed.',
    'mahasiswa.holder.refuse.expired': 'This request has expired. Ask the checker for a new one.',
    'mahasiswa.holder.refuse.notYetValid': 'This request is dated in the future. Check your device’s clock, or ask for a new one.',
    'mahasiswa.holder.tech.holder': 'Holder address',
    'mahasiswa.holder.tech.signedAs': 'Signed with the key of',
    'mahasiswa.holder.tech.domain': 'Signature domain',
    'mahasiswa.access.col.holder': 'Holder',
    'mahasiswa.access.holder.confirmed': 'Confirmed',
    'mahasiswa.access.holder.notConfirmed': 'Not confirmed',
    'mahasiswa.access.holder.linkOnly': 'Link only',
    'mahasiswa.access.holder.tip.confirmed': 'The checker asked you to prove you hold it, and the signature was yours.',
    'mahasiswa.access.holder.tip.notConfirmed':
      'The checker asked for a holder proof that did not pass (another key, expired, or used again).',
    'mahasiswa.access.holder.tip.linkOnly': 'Checked with the link only; nobody was asked to prove they hold it.',
  },
  id: {
    'mahasiswa.holder.title': 'Buktikan Anda pemegangnya',
    'mahasiswa.holder.lead.diploma':
      'Tautan saja bisa ditunjukkan siapa pun yang memilikinya. Saat pemeriksa meminta, tandatangani permintaan sekali pakainya dengan alamat ijazah Anda: pemeriksa jadi tahu yang menunjukkannya adalah Anda.',
    'mahasiswa.holder.lead.card':
      'Tautan saja bisa ditunjukkan siapa pun yang memilikinya. Saat pemeriksa meminta, tandatangani permintaan sekali pakainya dengan alamat KTM Anda: pemeriksa jadi tahu yang menunjukkannya adalah Anda.',
    'mahasiswa.holder.input': 'Kode permintaan dari pemeriksa',
    'mahasiswa.holder.inputHint': 'Tempel kode yang ia tunjukkan (ELISE-HC1.…), atau pindai kode QR-nya dengan kamera ponsel.',
    'mahasiswa.holder.read': 'Baca permintaan',
    'mahasiswa.holder.who.site': '{name} (situs web)',
    'mahasiswa.holder.who.api': '{name} (lewat API verifikasi ELISE)',
    'mahasiswa.holder.asking': '<b>{who}</b> meminta Anda membuktikan bahwa Anda pemegang <b>{what}</b>.',
    'mahasiswa.holder.what.diploma': 'ijazah #{id}',
    'mahasiswa.holder.what.card': 'KTM #{id}',
    'mahasiswa.holder.validity': 'Diminta {from}, berlaku sampai {until}.',
    'mahasiswa.holder.sends':
      'Menandatangani tidak membagikan apa pun yang baru: tanpa nilai, tanpa NIM. Hanya menunjukkan bahwa Anda memegang alamat tempat {what} tercatat. Tidak ada yang ditulis ke chain.',
    'mahasiswa.holder.caution': 'Tandatangani hanya jika Anda sedang bersama pemeriksa ini atau Anda sendiri yang memberinya tautan.',
    'mahasiswa.holder.sign': 'Tandatangani dan buat jawaban',
    'mahasiswa.holder.signing': 'Menandatangani…',
    'mahasiswa.holder.cancel': 'Batal',
    'mahasiswa.holder.answer.title': 'Jawaban Anda',
    'mahasiswa.holder.answer.hint':
      'Berikan ini kembali ke {who}: tunjukkan kode QR atau kirim kodenya. Hanya berlaku sekali, sampai {until}.',
    'mahasiswa.holder.answer.copy': 'Salin jawaban',
    'mahasiswa.holder.answer.qrAlt': 'Kode QR jawaban pemegang Anda',
    'mahasiswa.holder.answer.another': 'Jawab permintaan lain',
    'mahasiswa.holder.refuse.unreadable': 'Ini bukan permintaan pemegang ELISE, atau terpotong saat disalin.',
    'mahasiswa.holder.refuse.notHeld': 'Permintaan ini untuk kredensial yang tidak Anda pegang di sini. Tidak ada yang ditandatangani.',
    'mahasiswa.holder.refuse.holderChanged':
      'Permintaan ini menyebut alamat pemegang yang berbeda dari alamat tempat kredensial Anda tercatat. Tidak ada yang ditandatangani.',
    'mahasiswa.holder.refuse.expired': 'Permintaan ini sudah kedaluwarsa. Minta yang baru ke pemeriksa.',
    'mahasiswa.holder.refuse.notYetValid': 'Waktu permintaan ini di masa depan. Periksa jam perangkat Anda, atau minta yang baru.',
    'mahasiswa.holder.tech.holder': 'Alamat pemegang',
    'mahasiswa.holder.tech.signedAs': 'Ditandatangani dengan kunci',
    'mahasiswa.holder.tech.domain': 'Domain tanda tangan',
    'mahasiswa.access.col.holder': 'Pemegang',
    'mahasiswa.access.holder.confirmed': 'Dikonfirmasi',
    'mahasiswa.access.holder.notConfirmed': 'Tidak dikonfirmasi',
    'mahasiswa.access.holder.linkOnly': 'Hanya tautan',
    'mahasiswa.access.holder.tip.confirmed': 'Pemeriksa meminta Anda membuktikan bahwa Anda pemegangnya, dan tanda tangannya milik Anda.',
    'mahasiswa.access.holder.tip.notConfirmed':
      'Pemeriksa meminta bukti pemegang yang tidak lolos (kunci lain, kedaluwarsa, atau dipakai ulang).',
    'mahasiswa.access.holder.tip.linkOnly': 'Diperiksa dengan tautan saja; tidak ada yang diminta membuktikan pemegangnya.',
  },
})
