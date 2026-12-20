// /pemerintah/identitas: how many students per program have a NIK bound to their digital identity (counts only).
import { defineMessages } from '../../core.ts'

export default defineMessages({
  en: {
    'pemerintah.identity.metaTitle': 'Student identity',
    'pemerintah.identity.label': 'Government',
    'pemerintah.identity.title': 'Student identity',
    'pemerintah.identity.lead':
      'How many students per study program have a national ID number (NIK) that matches Dukcapil records and is bound to their digital identity, as reported by the identity operator. Counts only: no NIK, names or digital wallet addresses.',
    'pemerintah.identity.stat.verified': 'Verified',
    'pemerintah.identity.stat.verifiedHint': 'students with a bound NIK',
    'pemerintah.identity.stat.programs': 'Study programs',
    'pemerintah.identity.stat.programsHint': {
      one: 'of {count} program have bindings',
      other: 'of {count} programs have bindings',
    },
    'pemerintah.identity.stat.revoked': 'Revoked',
    'pemerintah.identity.stat.revokedHint': 'bindings revoked by students',
    'pemerintah.identity.table.title': 'By study program',
    'pemerintah.identity.table.lead': 'Counted from the bindings the identity operator forwarded to the ELISE network.',
    'pemerintah.identity.table.search': 'Search study programs',
    'pemerintah.identity.table.empty': 'No study programs yet.',
    'pemerintah.identity.col.program': 'Study program',
    'pemerintah.identity.col.active': 'Verified NIK',
    'pemerintah.identity.col.revoked': 'Revoked',
  },
  id: {
    'pemerintah.identity.metaTitle': 'Identitas mahasiswa',
    'pemerintah.identity.label': 'Pemerintah',
    'pemerintah.identity.title': 'Identitas mahasiswa',
    'pemerintah.identity.lead':
      'Berapa mahasiswa per prodi yang NIK-nya cocok dengan data Dukcapil dan terikat ke identitas digital mereka, dari operator identitas. Hanya jumlah: tanpa NIK, nama, atau alamat dompet digital.',
    'pemerintah.identity.stat.verified': 'Terverifikasi',
    'pemerintah.identity.stat.verifiedHint': 'mahasiswa dengan NIK terikat',
    'pemerintah.identity.stat.programs': 'Prodi',
    'pemerintah.identity.stat.programsHint': {
      one: 'dari {count} prodi punya pengikatan',
      other: 'dari {count} prodi punya pengikatan',
    },
    'pemerintah.identity.stat.revoked': 'Dicabut',
    'pemerintah.identity.stat.revokedHint': 'pengikatan yang dicabut mahasiswa',
    'pemerintah.identity.table.title': 'Per prodi',
    'pemerintah.identity.table.lead': 'Dihitung dari pengikatan yang diteruskan operator identitas ke jaringan ELISE.',
    'pemerintah.identity.table.search': 'Cari prodi',
    'pemerintah.identity.table.empty': 'Belum ada prodi.',
    'pemerintah.identity.col.program': 'Prodi',
    'pemerintah.identity.col.active': 'NIK terverifikasi',
    'pemerintah.identity.col.revoked': 'Dicabut',
  },
})
