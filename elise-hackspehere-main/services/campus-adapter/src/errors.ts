/** An error carrying the HTTP status the API should answer with. */
export const fail = (status: number, message: string) => Object.assign(new Error(message), { status })
