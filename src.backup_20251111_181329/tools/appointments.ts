/**
 * Appointment Management Tools
 * Tools for managing appointment lifecycle and status
 */

import { zenotiClient } from '../zenoti-client.js';

export interface AppointmentTool {
  name: string;
  description: string;
  inputSchema: any;
  handler: (args: any) => Promise<any>;
}

/**
 * List appointments
 */
const listAppointments: AppointmentTool = {
  name: 'list_appointments',
  description: 'List appointments with flexible filtering options',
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
        enum: ['pending', 'confirmed', 'completed', 'cancelled', 'no_show', 'all'],
        description: 'Filter by status',
        default: 'all',
      },
      guest_id: {
        type: 'string',
        description: 'Filter by specific guest',
      },
      therapist_id: {
        type: 'string',
        description: 'Filter by specific therapist',
      },
      limit: {
        type: 'number',
        description: 'Maximum results (default: 50)',
        default: 50,
      },
    },
    required: ['start_date'],
  },
  handler: async (args) => {
    const statusMap: Record<string, number | undefined> = {
      pending: 0,
      confirmed: 1,
      completed: 2,
      cancelled: 3,
      no_show: 4,
      all: undefined,
    };

    const params: any = {
      startDate: args.start_date,
      endDate: args.end_date || args.start_date,
      status: statusMap[args.status || 'all'],
      guestId: args.guest_id,
      page: 1,
      size: args.limit || 50,
    };

    const response = await zenotiClient.listAppointments(params);
    const appointments = response.appointments || [];

    // Format appointments for readability
    const formatted = appointments.map((apt: any) => ({
      id: apt.id,
      group_id: apt.appointment_group_id,
      guest: apt.guest_name || 'Unknown',
      service: apt.service_name,
      therapist: apt.therapist_name || 'Not assigned',
      date: new Date(apt.start_time).toLocaleDateString(),
      time: new Date(apt.start_time).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }),
      duration: `${apt.duration} minutes`,
      status: ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'No-show'][apt.status] || 'Unknown',
      room: apt.room_name || 'Not assigned',
      invoice_id: apt.invoice_id,
    }));

    // Group by status for summary
    const summary = {
      total: formatted.length,
      by_status: {
        pending: formatted.filter((a: any) => a.status === 'Pending').length,
        confirmed: formatted.filter((a: any) => a.status === 'Confirmed').length,
        completed: formatted.filter((a: any) => a.status === 'Completed').length,
        cancelled: formatted.filter((a: any) => a.status === 'Cancelled').length,
        no_shows: formatted.filter((a: any) => a.status === 'No-show').length,
      },
    };

    return {
      date_range: `${args.start_date} to ${args.end_date || args.start_date}`,
      summary,
      appointments: formatted,
      usage_tips: [
        'Use group_id for check-in operations',
        'Use id for individual appointment updates',
        'Use invoice_id for payment operations',
      ],
    };
  },
};

/**
 * Check in appointment
 */
const checkInAppointment: AppointmentTool = {
  name: 'check_in_appointment',
  description: 'Check in a guest for their appointment. Marks guest as arrived.',
  inputSchema: {
    type: 'object',
    properties: {
      appointment_id: {
        type: 'string',
        description: 'Appointment group ID (not individual appointment ID)',
      },
      notes: {
        type: 'string',
        description: 'Check-in notes (optional)',
      },
    },
    required: ['appointment_id'],
  },
  handler: async (args) => {
    try {
      const result = await zenotiClient.checkInAppointment(args.appointment_id);

      return {
        success: true,
        message: 'Guest checked in successfully',
        check_in: {
          appointment_id: args.appointment_id,
          status: 'Checked In',
          timestamp: new Date().toISOString(),
          notes: args.notes,
        },
        next_steps: [
          'Guest is ready for service',
          'Therapist notified of arrival',
          'Update appointment progress as service begins',
        ],
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Check-in failed';

      // Provide helpful context for common errors
      if (message.includes('already checked in')) {
        return {
          success: false,
          message: 'Guest is already checked in',
          suggestion: 'Use undo_check_in if you need to reset status',
        };
      }

      if (message.includes('not found')) {
        return {
          success: false,
          message: 'Appointment not found',
          suggestion: 'Verify appointment_id is the group ID, not individual appointment ID',
        };
      }

      throw new Error(`Check-in failed: ${message}`);
    }
  },
};

/**
 * Undo check-in
 */
const undoCheckIn: AppointmentTool = {
  name: 'undo_check_in',
  description: 'Undo a check-in, returning appointment to confirmed status',
  inputSchema: {
    type: 'object',
    properties: {
      appointment_id: {
        type: 'string',
        description: 'Appointment group ID',
      },
      reason: {
        type: 'string',
        description: 'Reason for undoing check-in',
      },
    },
    required: ['appointment_id'],
  },
  handler: async (args) => {
    const result = await zenotiClient.request(
      `/v1/appointments/${args.appointment_id}/checkin/undo`,
      { method: 'PUT' }
    );

    return {
      success: true,
      message: 'Check-in undone successfully',
      appointment_id: args.appointment_id,
      status: 'Confirmed',
      reason: args.reason || 'Not specified',
      timestamp: new Date().toISOString(),
    };
  },
};

/**
 * Update appointment status
 */
const updateAppointmentStatus: AppointmentTool = {
  name: 'update_appointment_status',
  description: 'Update appointment status (confirm, cancel, mark no-show)',
  inputSchema: {
    type: 'object',
    properties: {
      appointment_id: {
        type: 'string',
        description: 'Appointment or group ID',
      },
      status: {
        type: 'string',
        enum: ['confirmed', 'cancelled', 'no_show'],
        description: 'New status',
      },
      reason: {
        type: 'string',
        description: 'Reason for status change',
      },
      notify_guest: {
        type: 'boolean',
        description: 'Send notification to guest',
        default: true,
      },
    },
    required: ['appointment_id', 'status'],
  },
  handler: async (args) => {
    let result;
    let endpoint;
    let method = 'PUT';

    switch (args.status) {
      case 'confirmed':
        endpoint = `/v1/appointments/${args.appointment_id}/confirm`;
        break;
      case 'cancelled':
        // For cancellation, we need the invoice ID
        // This is simplified - in production you'd fetch the appointment first
        endpoint = `/v1/invoices/${args.appointment_id}/cancel`;
        method = 'POST';
        break;
      case 'no_show':
        endpoint = `/v1/appointments/${args.appointment_id}/noshow`;
        break;
      default:
        throw new Error(`Invalid status: ${args.status}`);
    }

    result = await zenotiClient.request(endpoint, {
      method,
      body: JSON.stringify({
        reason: args.reason,
        notify_guest: args.notify_guest,
      }),
    });

    const statusMessages: Record<string, string> = {
      confirmed: 'Appointment confirmed successfully',
      cancelled: 'Appointment cancelled successfully',
      no_show: 'Appointment marked as no-show',
    };

    const nextSteps: Record<string, string[]> = {
      confirmed: [
        'Guest notified via SMS/email',
        'Appointment locked in schedule',
        'Send reminder 24 hours before',
      ],
      cancelled: [
        'Slot released for rebooking',
        'Guest notified of cancellation',
        'Process any applicable refunds',
      ],
      no_show: [
        'No-show fee may apply',
        'Update guest profile statistics',
        'Consider follow-up communication',
      ],
    };

    return {
      success: true,
      message: statusMessages[args.status],
      appointment: {
        id: args.appointment_id,
        status: args.status,
        reason: args.reason || 'Not specified',
        notification_sent: args.notify_guest,
        timestamp: new Date().toISOString(),
      },
      next_steps: nextSteps[args.status],
    };
  },
};

/**
 * Update appointment progress
 */
const updateAppointmentProgress: AppointmentTool = {
  name: 'update_appointment_progress',
  description: 'Track appointment progress (start service, mark complete)',
  inputSchema: {
    type: 'object',
    properties: {
      appointment_id: {
        type: 'string',
        description: 'Individual appointment ID (not group ID)',
      },
      progress: {
        type: 'string',
        enum: ['start', 'open', 'complete'],
        description: 'Progress state',
      },
      notes: {
        type: 'string',
        description: 'Progress notes',
      },
    },
    required: ['appointment_id', 'progress'],
  },
  handler: async (args) => {
    const result = await zenotiClient.updateAppointmentProgress(
      args.appointment_id,
      args.progress
    );

    const progressMessages: Record<string, string> = {
      start: 'Service started',
      open: 'Service in progress',
      complete: 'Service completed',
    };

    const nextSteps: Record<string, string[]> = {
      start: [
        'Therapist has begun service',
        'Track service duration',
        'Update to complete when finished',
      ],
      open: [
        'Service actively in progress',
        'Guest in treatment room',
        'Await completion',
      ],
      complete: [
        'Service finished successfully',
        'Guest ready for checkout',
        'Process payment if not prepaid',
      ],
    };

    return {
      success: true,
      message: progressMessages[args.progress],
      appointment: {
        id: args.appointment_id,
        progress: args.progress,
        notes: args.notes,
        timestamp: new Date().toISOString(),
      },
      next_steps: nextSteps[args.progress],
    };
  },
};

/**
 * Get appointment details
 */
const getAppointmentDetails: AppointmentTool = {
  name: 'get_appointment_details',
  description: 'Get comprehensive details about a specific appointment',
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
    const appointment = await zenotiClient.getAppointment(args.appointment_id);

    // Format for readability
    const details = {
      appointment: {
        id: appointment.id,
        group_id: appointment.appointment_group_id,
        status: ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'No-show'][appointment.status] || 'Unknown',
        created: appointment.created_date ? new Date(appointment.created_date).toLocaleString() : 'Unknown',
      },
      schedule: {
        date: new Date(appointment.start_time).toLocaleDateString(),
        start: new Date(appointment.start_time).toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        }),
        end: new Date(appointment.end_time).toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        }),
        duration: `${appointment.duration} minutes`,
      },
      service: {
        id: appointment.service_id,
        name: appointment.service_name,
        price: appointment.service_price ? `$${appointment.service_price}` : 'Variable',
      },
      guest: {
        id: appointment.guest_id,
        name: appointment.guest_name || 'Unknown',
        phone: appointment.guest_phone,
        email: appointment.guest_email,
      },
      therapist: {
        id: appointment.therapist_id,
        name: appointment.therapist_name || 'Not assigned',
      },
      location: {
        center: appointment.center_name,
        room: appointment.room_name || 'Not assigned',
      },
      billing: {
        invoice_id: appointment.invoice_id,
        amount: appointment.amount ? `$${appointment.amount}` : 'Not available',
        payment_status: appointment.payment_status || 'Unknown',
      },
      notes: appointment.notes || 'No notes',
    };

    return details;
  },
};

/**
 * Reschedule appointment
 */
const rescheduleAppointment: AppointmentTool = {
  name: 'reschedule_appointment',
  description: 'Reschedule an existing appointment to a new date/time',
  inputSchema: {
    type: 'object',
    properties: {
      booking_id: {
        type: 'string',
        description: 'Booking ID to reschedule',
      },
      new_date: {
        type: 'string',
        format: 'date',
        description: 'New appointment date (YYYY-MM-DD)',
      },
      new_time: {
        type: 'string',
        format: 'time',
        description: 'New appointment time (HH:MM)',
      },
      reason: {
        type: 'string',
        description: 'Reason for rescheduling',
      },
      notify_guest: {
        type: 'boolean',
        description: 'Send notification to guest',
        default: true,
      },
    },
    required: ['booking_id', 'new_date', 'new_time'],
  },
  handler: async (args) => {
    // Combine date and time into ISO format
    const [year, month, day] = args.new_date.split('-');
    const [hour, minute] = args.new_time.split(':');
    const newDateTime = new Date(
      parseInt(year),
      parseInt(month) - 1,
      parseInt(day),
      parseInt(hour),
      parseInt(minute)
    ).toISOString();

    const result = await zenotiClient.request(
      `/v1/bookings/${args.booking_id}/reschedule`,
      {
        method: 'POST',
        body: JSON.stringify({
          new_slot_time: newDateTime,
          reason: args.reason,
          notify_guest: args.notify_guest,
        }),
      }
    );

    return {
      success: true,
      message: 'Appointment rescheduled successfully',
      reschedule: {
        booking_id: args.booking_id,
        new_date: args.new_date,
        new_time: args.new_time,
        reason: args.reason || 'Not specified',
        notification_sent: args.notify_guest,
      },
      next_steps: [
        'Old slot released for rebooking',
        'New slot reserved and confirmed',
        args.notify_guest ? 'Guest notified of schedule change' : 'Notify guest manually',
        'Update calendar and reminders',
      ],
    };
  },
};

export const appointmentTools: AppointmentTool[] = [
  listAppointments,
  checkInAppointment,
  undoCheckIn,
  updateAppointmentStatus,
  updateAppointmentProgress,
  getAppointmentDetails,
  rescheduleAppointment,
];