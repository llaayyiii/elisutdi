// Links to the public verifier. The proof package is the URL fragment, which browsers never send to a server.
import {
  type CardPackage,
  type DiplomaPackage,
  encodeCardPackage,
  encodeDiplomaPackage,
  encodeGradePackage,
  encodeKwitansi,
  type GradePackage,
  type KwitansiPackage,
} from '@elise/credentials'

const base = (verifierUrl: string) => (verifierUrl.endsWith('/') ? verifierUrl : `${verifierUrl}/`)

export const gradeLink = (verifierUrl: string, pkg: GradePackage) => `${base(verifierUrl)}nilai/#${encodeGradePackage(pkg)}`
export const diplomaLink = (verifierUrl: string, pkg: DiplomaPackage) => `${base(verifierUrl)}ijazah/#${encodeDiplomaPackage(pkg)}`
export const kwitansiLink = (verifierUrl: string, pkg: KwitansiPackage) => `${base(verifierUrl)}kwitansi/#${encodeKwitansi(pkg)}`
export const ktmLink = (verifierUrl: string, pkg: CardPackage) => `${base(verifierUrl)}ktm/#${encodeCardPackage(pkg)}`
