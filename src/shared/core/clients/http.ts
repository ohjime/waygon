// Each platform supplies a transport that owns its origin, timeout and session.
export type HttpClient = (path: string, options: RequestInit) => Promise<Response>
