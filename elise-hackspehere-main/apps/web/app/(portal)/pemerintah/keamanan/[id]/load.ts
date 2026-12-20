// Server-side loader for one scan's full detail, shared by the page (SSR) and the
// live polling route. Fetches every tab's data in parallel from the scanner service.
import { getLocale } from '@/lib/i18n'
import type { PortalUser } from '@/lib/permissions'
import type {
  ScanActivity,
  ScanFinding,
  ScanGraphEdge,
  ScanGraphNode,
  ScanInterceptRow,
  ScanModelTokens,
  ScanRemediation,
  ScanScopeRow,
  ScanTask,
} from '@/lib/services'
import { type ScanAsset, scannerApi } from '@/lib/services'

export type ScanDetailData = {
  id: string
  task: ScanTask | null
  findings: ScanFinding[]
  assets: ScanAsset[]
  activity: ScanActivity[]
  scope: ScanScopeRow[]
  tokens: ScanModelTokens[]
  graph: { nodes: ScanGraphNode[]; edges: ScanGraphEdge[] }
  intercept: ScanInterceptRow[]
  report: string
  /** remediation per finding (drafts in the viewer's language) */
  remediation: ScanRemediation[]
  errors: {
    findings?: string
    assets?: string
    activity?: string
    graph?: string
    intercept?: string
    report?: string
    remediation?: string
  }
}

export async function loadScanDetail(user: PortalUser, id: string): Promise<ScanDetailData> {
  const api = scannerApi(user)
  const locale = await getLocale()
  const [taskR, findingsR, assetsR, activityR, scopeR, tokensR, graphR, interceptR, reportR, remediationR] = await Promise.all([
    api.scan(id),
    api.findings(id),
    api.assets(id),
    api.activity(id),
    api.scope(id),
    api.tokens(id),
    api.graph(id),
    api.intercept(id),
    api.report(id),
    api.remediation(id, locale),
  ])
  return {
    id,
    task: taskR.ok ? taskR.data : null,
    findings: findingsR.ok ? findingsR.data : [],
    assets: assetsR.ok ? assetsR.data : [],
    activity: activityR.ok ? activityR.data : [],
    scope: scopeR.ok ? scopeR.data : [],
    tokens: tokensR.ok ? tokensR.data : [],
    graph: graphR.ok ? graphR.data : { nodes: [], edges: [] },
    intercept: interceptR.ok ? interceptR.data : [],
    report: reportR.ok ? reportR.data.markdown : '',
    remediation: remediationR.ok ? remediationR.data : [],
    errors: {
      findings: findingsR.ok ? undefined : findingsR.error,
      assets: assetsR.ok ? undefined : assetsR.error,
      activity: activityR.ok ? undefined : activityR.error,
      graph: graphR.ok ? undefined : graphR.error,
      intercept: interceptR.ok ? undefined : interceptR.error,
      report: reportR.ok ? undefined : reportR.error,
      remediation: remediationR.ok ? undefined : remediationR.error,
    },
  }
}
