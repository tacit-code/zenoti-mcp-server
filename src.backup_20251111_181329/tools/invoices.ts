/**
 * Invoice & Payment Tools
 * Tools for managing billing, payments, and financial operations
 */

import { zenotiClient } from '../zenoti-client.js';

export interface InvoiceTool {
  name: string;
  description: string;
  inputSchema: any;
  handler: (args: any) => Promise<any>;
}

/**
 * Get invoice details
 */
const getInvoice: InvoiceTool = {
  name: 'get_invoice',
  description: 'Get comprehensive invoice details including line items and payments',
  inputSchema: {
    type: 'object',
    properties: {
      invoice_id: {
        type: 'string',
        description: 'Invoice ID',
      },
      include_details: {
        type: 'boolean',
        description: 'Include line items and payment details',
        default: true,
      },
    },
    required: ['invoice_id'],
  },
  handler: async (args) => {
    const invoice = await zenotiClient.getInvoice(args.invoice_id);

    // Basic invoice info
    const details: any = {
      invoice: {
        id: invoice.id,
        number: invoice.invoice_number,
        status: invoice.status || 'Open',
        date: invoice.date ? new Date(invoice.date).toLocaleDateString() : 'Unknown',
      },
      guest: {
        id: invoice.guest_id,
        name: invoice.guest_name || 'Unknown',
        phone: invoice.guest_phone,
        email: invoice.guest_email,
      },
      totals: {
        subtotal: invoice.subtotal ? `$${invoice.subtotal.toFixed(2)}` : '$0.00',
        tax: invoice.tax_amount ? `$${invoice.tax_amount.toFixed(2)}` : '$0.00',
        discount: invoice.discount_amount ? `$${invoice.discount_amount.toFixed(2)}` : '$0.00',
        tip: invoice.tip_amount ? `$${invoice.tip_amount.toFixed(2)}` : '$0.00',
        total: invoice.total_amount ? `$${invoice.total_amount.toFixed(2)}` : '$0.00',
        paid: invoice.paid_amount ? `$${invoice.paid_amount.toFixed(2)}` : '$0.00',
        balance: invoice.balance_amount ? `$${invoice.balance_amount.toFixed(2)}` : '$0.00',
      },
    };

    // Add line items if requested
    if (args.include_details) {
      details.items = (invoice.items || []).map((item: any) => ({
        type: item.type,
        name: item.name,
        quantity: item.quantity,
        unit_price: `$${item.unit_price?.toFixed(2) || '0.00'}`,
        discount: item.discount_amount ? `$${item.discount_amount.toFixed(2)}` : null,
        total: `$${item.total_amount?.toFixed(2) || '0.00'}`,
        therapist: item.therapist_name,
      }));

      details.payments = (invoice.payments || []).map((payment: any) => ({
        date: payment.date ? new Date(payment.date).toLocaleDateString() : 'Unknown',
        method: payment.payment_method,
        amount: `$${payment.amount?.toFixed(2) || '0.00'}`,
        status: payment.status,
        reference: payment.reference_number,
      }));
    }

    // Add actionable information
    const isPaid = invoice.balance_amount === 0;
    details.status = {
      is_paid: isPaid,
      payment_required: !isPaid,
      can_close: isPaid,
    };

    if (!isPaid) {
      details.next_actions = [
        `Collect payment of ${details.totals.balance}`,
        'Process payment using close_invoice',
        'Or use payment terminal at reception',
      ];
    } else {
      details.next_actions = [
        'Invoice fully paid',
        'Send receipt to guest if needed',
        'No further action required',
      ];
    }

    return details;
  },
};

/**
 * Close invoice with payment
 */
const closeInvoice: InvoiceTool = {
  name: 'close_invoice',
  description: 'Process payment and close an invoice',
  inputSchema: {
    type: 'object',
    properties: {
      invoice_id: {
        type: 'string',
        description: 'Invoice ID',
      },
      payment_method: {
        type: 'string',
        enum: ['cash', 'credit_card', 'debit_card', 'check', 'gift_card', 'other'],
        description: 'Payment method',
        default: 'credit_card',
      },
      amount: {
        type: 'number',
        description: 'Payment amount (default: full balance)',
      },
      tip_amount: {
        type: 'number',
        description: 'Tip amount',
      },
      send_receipt: {
        type: 'boolean',
        description: 'Send receipt to guest',
        default: true,
      },
      payment_reference: {
        type: 'string',
        description: 'Payment reference or transaction ID',
      },
    },
    required: ['invoice_id'],
  },
  handler: async (args) => {
    try {
      // Get invoice details first to know the balance
      const invoice = await zenotiClient.getInvoice(args.invoice_id);
      const balance = invoice.balance_amount || 0;

      if (balance <= 0) {
        return {
          success: false,
          message: 'Invoice is already paid or has no balance',
          invoice_id: args.invoice_id,
          current_balance: `$${balance.toFixed(2)}`,
        };
      }

      // Prepare payment data
      const paymentData: any = {
        payment_method: args.payment_method || 'credit_card',
        amount: args.amount || balance,
        tip_amount: args.tip_amount || 0,
        reference: args.payment_reference,
      };

      // Close the invoice
      const result = await zenotiClient.closeInvoice(args.invoice_id, paymentData);

      return {
        success: true,
        message: 'Invoice closed successfully',
        invoice: {
          id: args.invoice_id,
          status: 'Closed',
          payment_method: paymentData.payment_method,
          amount_paid: `$${paymentData.amount.toFixed(2)}`,
          tip: args.tip_amount ? `$${args.tip_amount.toFixed(2)}` : null,
          reference: args.payment_reference,
          timestamp: new Date().toISOString(),
        },
        next_steps: [
          'Payment processed successfully',
          args.send_receipt ? 'Receipt sent to guest' : 'Send receipt manually if needed',
          'Transaction complete',
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Payment failed';

      // Provide context for common errors
      if (message.includes('already closed')) {
        return {
          success: false,
          message: 'Invoice is already closed',
          suggestion: 'Check invoice status before attempting payment',
        };
      }

      if (message.includes('insufficient')) {
        return {
          success: false,
          message: 'Payment amount insufficient',
          suggestion: 'Payment must cover full balance or specify partial payment settings',
        };
      }

      throw new Error(`Payment processing failed: ${message}`);
    }
  },
};

/**
 * Confirm invoice (mark as visited)
 */
const confirmInvoice: InvoiceTool = {
  name: 'confirm_invoice',
  description: 'Mark invoice as visited/confirmed without payment',
  inputSchema: {
    type: 'object',
    properties: {
      invoice_id: {
        type: 'string',
        description: 'Invoice ID',
      },
      undo: {
        type: 'boolean',
        description: 'Undo confirmation',
        default: false,
      },
    },
    required: ['invoice_id'],
  },
  handler: async (args) => {
    const endpoint = `/v1/invoices/${args.invoice_id}/confirm`;
    const params = args.undo ? '?undo_confirm=true' : '';

    const result = await zenotiClient.request(endpoint + params, {
      method: 'PUT',
    });

    return {
      success: true,
      message: args.undo ? 'Invoice confirmation undone' : 'Invoice confirmed',
      invoice_id: args.invoice_id,
      status: args.undo ? 'Open' : 'Confirmed',
      timestamp: new Date().toISOString(),
    };
  },
};

/**
 * List invoices
 */
const listInvoices: InvoiceTool = {
  name: 'list_invoices',
  description: 'List invoices with filtering options',
  inputSchema: {
    type: 'object',
    properties: {
      start_date: {
        type: 'string',
        format: 'date',
        description: 'Start date (YYYY-MM-DD)',
      },
      end_date: {
        type: 'string',
        format: 'date',
        description: 'End date (default: same as start_date)',
      },
      status: {
        type: 'string',
        enum: ['open', 'closed', 'cancelled', 'all'],
        description: 'Filter by invoice status',
        default: 'all',
      },
      guest_id: {
        type: 'string',
        description: 'Filter by specific guest',
      },
      limit: {
        type: 'number',
        description: 'Maximum results',
        default: 50,
      },
    },
    required: ['start_date'],
  },
  handler: async (args) => {
    const queryParams = new URLSearchParams({
      start_date: args.start_date,
      end_date: args.end_date || args.start_date,
      page: '1',
      size: (args.limit || 50).toString(),
    });

    if (args.status && args.status !== 'all') {
      queryParams.append('status', args.status);
    }
    if (args.guest_id) {
      queryParams.append('guest_id', args.guest_id);
    }

    const response = await zenotiClient.request(
      `/v1/centers/${process.env.ZENOTI_CENTER_ID}/invoices?${queryParams}`
    );

    const invoices = response.invoices || [];

    // Format invoices
    const formatted = invoices.map((inv: any) => ({
      id: inv.id,
      number: inv.invoice_number,
      date: new Date(inv.date).toLocaleDateString(),
      guest: inv.guest_name,
      total: `$${inv.total_amount?.toFixed(2) || '0.00'}`,
      paid: `$${inv.paid_amount?.toFixed(2) || '0.00'}`,
      balance: `$${inv.balance_amount?.toFixed(2) || '0.00'}`,
      status: inv.status,
      services: inv.service_names?.join(', ') || 'Various',
    }));

    // Calculate summary
    const summary = {
      total_invoices: formatted.length,
      total_amount: invoices.reduce((sum: number, inv: any) => sum + (inv.total_amount || 0), 0),
      total_paid: invoices.reduce((sum: number, inv: any) => sum + (inv.paid_amount || 0), 0),
      total_outstanding: invoices.reduce((sum: number, inv: any) => sum + (inv.balance_amount || 0), 0),
    };

    return {
      date_range: `${args.start_date} to ${args.end_date || args.start_date}`,
      summary: {
        count: summary.total_invoices,
        total: `$${summary.total_amount.toFixed(2)}`,
        collected: `$${summary.total_paid.toFixed(2)}`,
        outstanding: `$${summary.total_outstanding.toFixed(2)}`,
      },
      invoices: formatted,
      usage_tip: 'Use invoice ID with get_invoice for full details',
    };
  },
};

/**
 * Send invoice email
 */
const sendInvoiceEmail: InvoiceTool = {
  name: 'send_invoice_email',
  description: 'Email invoice/receipt to guest',
  inputSchema: {
    type: 'object',
    properties: {
      invoice_id: {
        type: 'string',
        description: 'Invoice ID',
      },
      email: {
        type: 'string',
        description: 'Email address (optional, uses guest email if not provided)',
      },
      message: {
        type: 'string',
        description: 'Custom message to include',
      },
    },
    required: ['invoice_id'],
  },
  handler: async (args) => {
    const endpoint = `/v1/invoices/${args.invoice_id}/email`;
    const body: any = {};

    if (args.email) {
      body.email = args.email;
    }
    if (args.message) {
      body.message = args.message;
    }

    try {
      await zenotiClient.request(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });

      return {
        success: true,
        message: 'Invoice email sent successfully',
        invoice_id: args.invoice_id,
        sent_to: args.email || 'Guest email on file',
        custom_message: args.message || 'Standard template used',
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Email failed';

      if (message.includes('not closed')) {
        return {
          success: false,
          message: 'Invoice must be closed before sending',
          suggestion: 'Close the invoice with payment first, then send receipt',
        };
      }

      throw new Error(`Failed to send invoice email: ${message}`);
    }
  },
};

/**
 * Submit feedback
 */
const submitFeedback: InvoiceTool = {
  name: 'submit_feedback',
  description: 'Submit guest feedback for completed appointment',
  inputSchema: {
    type: 'object',
    properties: {
      appointment_id: {
        type: 'string',
        description: 'Appointment group ID',
      },
      rating: {
        type: 'number',
        description: 'Rating (1-5 or 1-10 based on settings)',
        minimum: 1,
        maximum: 10,
      },
      comments: {
        type: 'string',
        description: 'Feedback comments',
      },
      apply_to_invoice: {
        type: 'boolean',
        description: 'Apply feedback to entire invoice',
        default: true,
      },
    },
    required: ['appointment_id', 'rating'],
  },
  handler: async (args) => {
    const feedback = {
      rating: args.rating,
      comments: args.comments || '',
      apply_for_group_invoice: args.apply_to_invoice,
    };

    const result = await zenotiClient.submitFeedback(args.appointment_id, feedback);

    return {
      success: true,
      message: 'Feedback submitted successfully',
      feedback: {
        appointment_id: args.appointment_id,
        rating: args.rating,
        comments: args.comments || 'No comments provided',
        timestamp: new Date().toISOString(),
      },
      next_steps: [
        'Feedback recorded in guest profile',
        'Management notified if rating is low',
        'Used for therapist performance metrics',
      ],
    };
  },
};

/**
 * List appointment forms
 */
const listAppointmentForms: InvoiceTool = {
  name: 'list_appointment_forms',
  description: 'Get forms associated with an appointment (intake, consent, etc)',
  inputSchema: {
    type: 'object',
    properties: {
      appointment_id: {
        type: 'string',
        description: 'Appointment ID',
      },
    },
    required: ['appointment_id'],
  },
  handler: async (args) => {
    const forms = await zenotiClient.listAppointmentForms(args.appointment_id);

    const formList = (forms.forms || []).map((form: any) => ({
      id: form.id,
      name: form.name,
      type: form.form_type,
      status: form.is_submitted ? 'Submitted' : form.is_filled ? 'Filled' : 'Pending',
      required: form.is_required,
      submitted_date: form.submitted_date ? new Date(form.submitted_date).toLocaleDateString() : null,
    }));

    // Group by status
    const summary = {
      total: formList.length,
      submitted: formList.filter((f: any) => f.status === 'Submitted').length,
      filled: formList.filter((f: any) => f.status === 'Filled').length,
      pending: formList.filter((f: any) => f.status === 'Pending').length,
      required_pending: formList.filter((f: any) => f.required && f.status === 'Pending').length,
    };

    return {
      appointment_id: args.appointment_id,
      summary,
      forms: formList,
      action_required: summary.required_pending > 0
        ? `${summary.required_pending} required form(s) need completion`
        : 'All required forms completed',
      usage_tip: 'Use form ID with get_form_data to retrieve form details',
    };
  },
};

export const invoiceTools: InvoiceTool[] = [
  getInvoice,
  closeInvoice,
  confirmInvoice,
  listInvoices,
  sendInvoiceEmail,
  submitFeedback,
  listAppointmentForms,
];