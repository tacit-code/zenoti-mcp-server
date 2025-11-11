/**
 * Zenoti API Client
 * Handles all API communication with proper authentication and error handling
 */

import fetch, { RequestInit, Response } from 'node-fetch';

export interface ZenotiConfig {
  apiKey: string;
  apiUrl: string;
  centerId: string;
  orgId?: string;
}

export interface ZenotiError {
  code: number;
  message: string;
  details?: any;
}

export class ZenotiClient {
  private config: ZenotiConfig;
  // private accessToken?: string;  // Reserved for future bearer token implementation
  // private tokenExpiry?: Date;     // Reserved for future bearer token implementation

  constructor(config?: Partial<ZenotiConfig>) {
    this.config = {
      apiKey: config?.apiKey || process.env.ZENOTI_API_KEY || '',
      apiUrl: config?.apiUrl || process.env.ZENOTI_API_URL || 'https://api.zenoti.com',
      centerId: config?.centerId || process.env.ZENOTI_CENTER_ID || '',
      orgId: config?.orgId || process.env.ZENOTI_ORG_ID,
    };

    if (!this.config.apiKey) {
      throw new Error('Zenoti API key is required');
    }
    if (!this.config.centerId) {
      throw new Error('Zenoti center ID is required');
    }
  }

  /**
   * Make an authenticated API request
   */
  async request<T = any>(
    endpoint: string,
    options: RequestInit = {}
  ): Promise<T> {
    // Build full URL
    const url = `${this.config.apiUrl}${endpoint}`;

    // Get authorization header
    const authHeader = await this.getAuthHeader();

    // Merge headers
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': authHeader,
      ...options.headers,
    };

    // Make the request with retry logic
    let lastError: Error | null = null;
    const maxRetries = 3;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const response = await fetch(url, {
          ...options,
          headers,
        });

        // Handle rate limiting
        if (response.status === 429) {
          const retryAfter = response.headers.get('Retry-After');
          const delay = retryAfter ? parseInt(retryAfter) * 1000 : (attempt + 1) * 2000;
          await this.delay(delay);
          continue;
        }

        // Check for errors
        if (!response.ok) {
          const error = await this.parseError(response);
          throw new Error(error.message);
        }

        // Parse response
        const contentType = response.headers.get('content-type');
        if (contentType?.includes('application/json')) {
          return await response.json() as T;
        } else {
          return await response.text() as any as T;
        }
      } catch (error) {
        lastError = error as Error;

        // Don't retry on client errors (4xx except 429)
        if (error instanceof Error && error.message.includes('4') && !error.message.includes('429')) {
          throw error;
        }

        // Exponential backoff for retries
        if (attempt < maxRetries - 1) {
          await this.delay((attempt + 1) * 1000);
        }
      }
    }

    throw lastError || new Error('Request failed after retries');
  }

  /**
   * Get authorization header (API key or bearer token)
   */
  private async getAuthHeader(): Promise<string> {
    // For now, use API key directly
    // In production, consider using bearer tokens for better security
    return `apikey ${this.config.apiKey}`;

    // Bearer token implementation (optional):
    // if (!this.accessToken || this.isTokenExpired()) {
    //   await this.generateAccessToken();
    // }
    // return `bearer ${this.accessToken}`;
  }

  // Bearer token implementation methods (reserved for future use)
  // /**
  //  * Generate access token from API key
  //  */
  // private async generateAccessToken(): Promise<void> {
  //   const response = await fetch(`${this.config.apiUrl}/v1/tokens`, {
  //     method: 'POST',
  //     headers: {
  //       'Authorization': `apikey ${this.config.apiKey}`,
  //       'Content-Type': 'application/json',
  //     },
  //   });

  //   if (!response.ok) {
  //     throw new Error('Failed to generate access token');
  //   }

  //   const data = await response.json() as any;
  //   this.accessToken = data.access_token;

  //   // Set token expiry (usually 1 hour)
  //   this.tokenExpiry = new Date();
  //   this.tokenExpiry.setHours(this.tokenExpiry.getHours() + 1);
  // }

  // /**
  //  * Check if token is expired
  //  */
  // private isTokenExpired(): boolean {
  //   if (!this.tokenExpiry) return true;
  //   return new Date() >= this.tokenExpiry;
  // }

  /**
   * Parse error response
   */
  private async parseError(response: Response): Promise<ZenotiError> {
    try {
      const contentType = response.headers.get('content-type');
      if (contentType?.includes('application/json')) {
        const error = await response.json() as any;
        return {
          code: response.status,
          message: error.message || error.error || `HTTP ${response.status}: ${response.statusText}`,
          details: error,
        };
      }
    } catch {
      // Ignore JSON parsing errors
    }

    return {
      code: response.status,
      message: `HTTP ${response.status}: ${response.statusText}`,
    };
  }

  /**
   * Helper to delay execution
   */
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // Convenience methods for common operations

  /**
   * Get list of services
   */
  async getServices(page: number = 1, size: number = 100): Promise<any> {
    return this.request(`/v1/centers/${this.config.centerId}/services?page=${page}&size=${size}`);
  }

  /**
   * Get list of therapists
   */
  async getTherapists(serviceId?: string): Promise<any> {
    let endpoint = `/v1/centers/${this.config.centerId}/therapists`;
    if (serviceId) {
      endpoint += `?service_id=${serviceId}`;
    }
    return this.request(endpoint);
  }

  /**
   * Search for guests
   */
  async searchGuests(query: string, page: number = 1, size: number = 10): Promise<any> {
    return this.request(
      `/v1/centers/${this.config.centerId}/guests?search=${encodeURIComponent(query)}&page=${page}&size=${size}`
    );
  }

  /**
   * Create a new guest
   */
  async createGuest(guestData: any): Promise<any> {
    return this.request(`/v1/centers/${this.config.centerId}/guests`, {
      method: 'POST',
      body: JSON.stringify(guestData),
    });
  }

  /**
   * Get guest details
   */
  async getGuest(guestId: string): Promise<any> {
    return this.request(`/v1/centers/${this.config.centerId}/guests/${guestId}`);
  }

  /**
   * Update guest
   */
  async updateGuest(guestId: string, updates: any): Promise<any> {
    return this.request(`/v1/guests/${guestId}`, {
      method: 'PUT',
      body: JSON.stringify(updates),
    });
  }

  /**
   * List appointments
   */
  async listAppointments(params: {
    startDate: string;
    endDate?: string;
    status?: number;
    guestId?: string;
    page?: number;
    size?: number;
  }): Promise<any> {
    const queryParams = new URLSearchParams({
      start_date: params.startDate,
      end_date: params.endDate || params.startDate,
      page: (params.page || 1).toString(),
      size: (params.size || 50).toString(),
    });

    if (params.status !== undefined) {
      queryParams.append('status', params.status.toString());
    }
    if (params.guestId) {
      queryParams.append('guest_id', params.guestId);
    }

    return this.request(`/v1/centers/${this.config.centerId}/appointments?${queryParams}`);
  }

  /**
   * Get appointment details
   */
  async getAppointment(appointmentId: string): Promise<any> {
    return this.request(`/v1/appointments/${appointmentId}`);
  }

  /**
   * Check in appointment
   */
  async checkInAppointment(appointmentGroupId: string): Promise<any> {
    return this.request(`/v1/appointments/${appointmentGroupId}/checkin`, {
      method: 'PUT',
    });
  }

  /**
   * Update appointment progress
   */
  async updateAppointmentProgress(appointmentId: string, progress: string): Promise<any> {
    return this.request(`/v1/appointments/${appointmentId}/progress`, {
      method: 'PUT',
      body: JSON.stringify({ progress }),
    });
  }

  /**
   * Mark appointment as no-show
   */
  async markNoShow(appointmentGroupId: string): Promise<any> {
    return this.request(`/v1/appointments/${appointmentGroupId}/noshow`, {
      method: 'PUT',
    });
  }

  /**
   * Get invoice details
   */
  async getInvoice(invoiceId: string): Promise<any> {
    return this.request(`/v1/invoices/${invoiceId}`);
  }

  /**
   * Close invoice
   */
  async closeInvoice(invoiceId: string, paymentData?: any): Promise<any> {
    return this.request(`/v1/invoices/${invoiceId}/close`, {
      method: 'POST',
      body: JSON.stringify(paymentData || {}),
    });
  }

  /**
   * Create service booking (Step 1 of 4)
   */
  async createBooking(bookingData: any): Promise<any> {
    return this.request(`/v1/centers/${this.config.centerId}/bookings`, {
      method: 'POST',
      body: JSON.stringify(bookingData),
    });
  }

  /**
   * Get available slots (Step 2 of 4)
   */
  async getAvailableSlots(bookingId: string): Promise<any> {
    return this.request(`/v1/centers/${this.config.centerId}/bookings/${bookingId}/slots`);
  }

  /**
   * Reserve slot (Step 3 of 4)
   */
  async reserveSlot(bookingId: string, slotTime: string): Promise<any> {
    return this.request(`/v1/centers/${this.config.centerId}/bookings/${bookingId}/reserve`, {
      method: 'POST',
      body: JSON.stringify({ slot_time: slotTime }),
    });
  }

  /**
   * Confirm booking (Step 4 of 4)
   */
  async confirmBooking(bookingId: string, payLater: boolean = true): Promise<any> {
    return this.request(`/v1/centers/${this.config.centerId}/bookings/${bookingId}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ pay_later: payLater }),
    });
  }

  /**
   * Cancel booking
   */
  async cancelBooking(invoiceId: string, reason?: string): Promise<any> {
    return this.request(`/v1/invoices/${invoiceId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  /**
   * List appointment forms
   */
  async listAppointmentForms(appointmentId: string): Promise<any> {
    return this.request(`/v1/appointments/${appointmentId}/forms`);
  }

  /**
   * Get form data
   */
  async getFormData(appointmentId: string, formId: string): Promise<any> {
    return this.request(`/v1/appointments/${appointmentId}/forms/${formId}`);
  }

  /**
   * Submit feedback
   */
  async submitFeedback(appointmentGroupId: string, feedback: any): Promise<any> {
    return this.request(`/v1/appointments/${appointmentGroupId}/feedback`, {
      method: 'POST',
      body: JSON.stringify(feedback),
    });
  }
}

// Export singleton instance
export const zenotiClient = new ZenotiClient();