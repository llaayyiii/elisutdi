// What a running `pnpm demo` leaves for helper commands in its data dir: the URLs of the attester and the anchoring-job
// with this run's secrets for them. Written with mode 0600 when the services are up and removed when the launcher stops.

export const RUN_FILE = 'run.json'

type Service = { url: string; secret: string }
export type RunInfo = { attester: Service; anchoring?: Service }
