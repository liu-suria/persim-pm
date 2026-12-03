/** The error every API call throws on a non-2xx reply. */
export class ApiError extends Error {
  status: number;
  /** Parsed JSON error body (e.g. `{ otpRequired: true }`), when the server sent one. */
  data?: Record<string, unknown>;
  constructor(message: string, status: number, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.data = data;
  }
}
