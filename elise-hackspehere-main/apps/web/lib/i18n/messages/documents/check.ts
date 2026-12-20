// The document check panel under upload forms: an AI reads the file, code compares it with the data, the admin decides.
import { defineMessages } from '../../core.ts'

export default defineMessages({
  en: {
    'documents.check.title': 'Document checker',
    'documents.check.badgeTitle': 'Suggestion from the AI document checker; the admin decides',
    'documents.check.result.cocok': 'Matches',
    'documents.check.result.tidak_cocok': 'No match',
    'documents.check.result.tidak_terbaca': 'Unreadable',
    'documents.check.result.tidak_tersedia': 'Unavailable',
    'documents.check.finding': 'document says “{document}”, recorded data says “{submitted}”',
    'documents.check.disclaimer': 'This check is an AI suggestion that code compares with the data; the decision stays with you.',
    'documents.check.hint.on':
      'Before it is recorded, the AI document checker reads this file and code compares it with {what}. The result is a suggestion; you can still record it.',
    'documents.check.hint.off': 'The AI document checker is not configured; files are recorded right away as usual.',
  },
  id: {
    'documents.check.title': 'Pemeriksa dokumen',
    'documents.check.badgeTitle': 'Saran pemeriksa dokumen AI; keputusan tetap di admin',
    'documents.check.result.cocok': 'Cocok',
    'documents.check.result.tidak_cocok': 'Tidak cocok',
    'documents.check.result.tidak_terbaca': 'Tidak terbaca',
    'documents.check.result.tidak_tersedia': 'Tidak tersedia',
    'documents.check.finding': 'dokumen “{document}”, data yang dicatat “{submitted}”',
    'documents.check.disclaimer': 'Pemeriksaan ini saran AI yang dibandingkan dengan data oleh kode; keputusan tetap di Anda.',
    'documents.check.hint.on':
      'Sebelum dicatat, pemeriksa dokumen AI membaca berkas ini dan kode membandingkannya dengan {what}. Hasilnya saran; Anda tetap bisa mencatat.',
    'documents.check.hint.off': 'Pemeriksa dokumen AI belum dikonfigurasi; berkas langsung dicatat seperti biasa.',
  },
})
