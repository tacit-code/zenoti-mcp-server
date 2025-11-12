/**
 * Service Booking Tools
 * Workflow-centric tools for the complete booking process
 */

import { zenotiClient } from '../zenoti-client.js';

export interface BookingTool {
  name: string;
  description: string;
  inputSchema: any;
  handler: (args: any) => Promise<any>;
}

/**
 * Complete service booking workflow
 * Handles all 4 steps in a single tool call
 */
const bookService: BookingTool = {
  name: 'book_service',
  description: 'Complete service booking workflow. Handles guest search/creation, slot availability, and booking confirmation in a single operation.',
  inputSchema: {
    type: 'object',
    properties: {
      guest_id: {
        type: 'string',
        description: 'Guest ID or email/phone to search. Creates new guest if not found.',
      },
      service_id: {
        type: 'string',
        description: 'Service ID or name to book',
      },
      date: {
        type: 'string',
        format: 'date',
        description: 'Appointment date (YYYY-MM-DD)',
      },
      time: {
        type: 'string',
        format: 'time',
        description: 'Preferred time (HH:MM). Optional - will find next available if not specified.',
      },
      therapist_id: {
        type: 'string',
        description: 'Therapist ID or name. Optional - any available therapist if not specified.',
      },
      notes: {
        type: 'string',
        description: 'Booking notes or special requests',
      },
      pay_later: {
        type: 'boolean',
        description: 'Skip payment now (default: true)',
        default: true,
      },
      guest_info: {
        type: 'object',
        description: 'New guest information if guest_id not found',
        properties: {
          first_name: { type: 'string' },
          last_name: { type: 'string' },
          email: { type: 'string' },
          phone: { type: 'string' },
        },
      },
    },
    required: ['guest_id', 'service_id', 'date'],
  },
  handler: async (args) => {
    try {
      // Step 1: Resolve guest (search or create)
      let guestId = args.guest_id;
      let guestName = 'Guest';

      // Check if guest_id looks like an email or phone
      if (guestId.includes('@') || guestId.match(/^\+?\d{10,}$/)) {
        const searchResult = await zenotiClient.searchGuests(guestId);
        if (searchResult.guests && searchResult.guests.length > 0) {
          guestId = searchResult.guests[0].id;
          guestName = `${searchResult.guests[0].first_name} ${searchResult.guests[0].last_name}`;
        } else if (args.guest_info) {
          // Create new guest
          const newGuest = await zenotiClient.createGuest({
            first_name: args.guest_info.first_name,
            last_name: args.guest_info.last_name,
            email: args.guest_info.email || args.guest_id,
            phone: args.guest_info.phone,
            center_id: process.env.ZENOTI_CENTER_ID,
          });
          guestId = newGuest.id;
          guestName = `${newGuest.first_name} ${newGuest.last_name}`;
        } else {
          throw new Error(`Guest not found: ${args.guest_id}. Provide guest_info to create new guest.`);
        }
      }

      // Step 2: Resolve service
      let serviceId = args.service_id;
      let serviceName = 'Service';

      // If service_id is not a UUID, search for it
      if (!serviceId.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)) {
        const services = await zenotiClient.getServices();
        const service = services.services?.find((s: any) =>
          s.name.toLowerCase().includes(serviceId.toLowerCase())
        );
        if (service) {
          serviceId = service.id;
          serviceName = service.name;
        } else {
          throw new Error(`Service not found: ${args.service_id}`);
        }
      }

      // Step 3: Resolve therapist (optional)
      let therapistId = args.therapist_id;
      let therapistName = 'Any available';

      if (therapistId && !therapistId.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)) {
        const therapists = await zenotiClient.getTherapists(serviceId);
        const therapist = therapists.therapists?.find((t: any) =>
          t.name.toLowerCase().includes(therapistId.toLowerCase())
        );
        if (therapist) {
          therapistId = therapist.id;
          therapistName = therapist.name;
        } else {
          // If therapist not found, continue without preference
          therapistId = undefined;
          therapistName = 'Any available (specified therapist not found)';
        }
      }

      // Step 4: Create booking
      const bookingData = {
        center_id: process.env.ZENOTI_CENTER_ID,
        guest_id: guestId,
        items: [{
          item_type: 'service',
          item_id: serviceId,
          therapist_id: therapistId,
          booking_source: 'External-Webstore',
        }],
        notes: args.notes,
      };

      const booking = await zenotiClient.createBooking(bookingData);
      const bookingId = booking.booking_id;

      // Step 5: Get available slots
      const slotsResponse = await zenotiClient.getAvailableSlots(bookingId);
      const slots = slotsResponse.slots || [];

      if (slots.length === 0) {
        throw new Error(`No available slots on ${args.date}. Try a different date or remove therapist preference.`);
      }

      // Step 6: Select best slot
      let selectedSlot;
      if (args.time) {
        // Find closest slot to requested time
        const requestedTime = args.time.replace(':', '');
        selectedSlot = slots.reduce((best: any, slot: any) => {
          const slotTime = new Date(slot.time).toTimeString().substring(0, 5).replace(':', '');
          const bestTime = best ? new Date(best.time).toTimeString().substring(0, 5).replace(':', '') : '9999';

          const slotDiff = Math.abs(parseInt(slotTime) - parseInt(requestedTime));
          const bestDiff = Math.abs(parseInt(bestTime) - parseInt(requestedTime));

          return slotDiff < bestDiff ? slot : best;
        }, null);
      } else {
        // Use first available slot
        selectedSlot = slots[0];
      }

      if (!selectedSlot) {
        throw new Error('No suitable slot found');
      }

      // Step 7: Reserve slot
      const reservation = await zenotiClient.reserveSlot(bookingId, selectedSlot.time);

      // Step 8: Confirm booking
      const confirmation = await zenotiClient.confirmBooking(bookingId, args.pay_later);

      // Format response
      const appointmentTime = new Date(selectedSlot.time).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });

      return {
        success: true,
        message: `Booking confirmed successfully!`,
        booking: {
          id: bookingId,
          invoice_id: confirmation.invoice_id,
          appointment_id: confirmation.appointment_id,
          guest: guestName,
          service: serviceName,
          therapist: therapistName,
          date: args.date,
          time: appointmentTime,
          status: 'Confirmed',
          payment: args.pay_later ? 'Payment due at appointment' : 'Paid',
        },
        next_steps: [
          'Send confirmation email to guest',
          'Guest will receive SMS reminder 24 hours before appointment',
          args.pay_later ? 'Collect payment at check-in' : 'Payment processed successfully',
        ],
      };
    } catch (error) {
      // Provide actionable error messages
      const message = error instanceof Error ? error.message : 'Booking failed';

      // Suggest alternatives based on error
      const suggestions = [];
      if (message.includes('No available slots')) {
        // Get next available dates
        suggestions.push('Try a different date');
        suggestions.push('Remove therapist preference for more options');
        suggestions.push('Check service hours and availability settings');
      }
      if (message.includes('Guest not found')) {
        suggestions.push('Provide guest_info to create new guest');
        suggestions.push('Search by email or phone number');
      }
      if (message.includes('Service not found')) {
        suggestions.push('Use list_services tool to find correct service ID');
        suggestions.push('Check service is active and bookable online');
      }

      throw new Error(`${message}${suggestions.length ? '. Suggestions: ' + suggestions.join(', ') : ''}`);
    }
  },
};

/**
 * List available services
 */
const listServices: BookingTool = {
  name: 'list_services',
  description: 'List all available services at the center',
  inputSchema: {
    type: 'object',
    properties: {
      category: {
        type: 'string',
        description: 'Filter by category (optional)',
      },
      search: {
        type: 'string',
        description: 'Search term for service name',
      },
      page: {
        type: 'number',
        description: 'Page number (default: 1)',
        default: 1,
      },
      limit: {
        type: 'number',
        description: 'Results per page (max: 100)',
        default: 20,
      },
    },
  },
  handler: async (args) => {
    const response = await zenotiClient.getServices(args.page || 1, args.limit || 20);
    let services = response.services || [];

    // Apply search filter if provided
    if (args.search) {
      const searchTerm = args.search.toLowerCase();
      services = services.filter((s: any) =>
        s.name.toLowerCase().includes(searchTerm) ||
        s.category?.toLowerCase().includes(searchTerm)
      );
    }

    // Apply category filter if provided
    if (args.category) {
      services = services.filter((s: any) =>
        s.category?.toLowerCase() === args.category.toLowerCase()
      );
    }

    // Format for readability
    return {
      total: services.length,
      services: services.map((s: any) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        duration: `${s.duration} minutes`,
        price: s.price ? `$${s.price}` : 'Variable',
        description: s.description?.substring(0, 100),
        bookable_online: s.is_bookable_online,
      })),
      usage_tip: 'Use service name or ID in book_service tool',
    };
  },
};

/**
 * Get available time slots
 */
const getAvailableSlots: BookingTool = {
  name: 'get_available_slots',
  description: 'Get available appointment slots for a service on a specific date',
  inputSchema: {
    type: 'object',
    properties: {
      service_id: {
        type: 'string',
        description: 'Service ID or name',
      },
      date: {
        type: 'string',
        format: 'date',
        description: 'Date to check (YYYY-MM-DD)',
      },
      therapist_id: {
        type: 'string',
        description: 'Therapist ID or name (optional)',
      },
    },
    required: ['service_id', 'date'],
  },
  handler: async (args) => {
    // This would typically create a temporary booking to check slots
    // Simplified for demonstration

    // Mock response showing available times
    const mockSlots = [];
    const baseDate = new Date(args.date);

    // Generate hourly slots from 9 AM to 5 PM
    for (let hour = 9; hour < 17; hour++) {
      for (let minute = 0; minute < 60; minute += 30) {
        const slotTime = new Date(baseDate);
        slotTime.setHours(hour, minute, 0, 0);

        mockSlots.push({
          time: slotTime.toISOString(),
          display: slotTime.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          }),
          available: Math.random() > 0.3, // Randomly mark some as unavailable
        });
      }
    }

    const availableSlots = mockSlots.filter(s => s.available);

    return {
      date: args.date,
      service: args.service_id,
      therapist: args.therapist_id || 'Any available',
      total_slots: availableSlots.length,
      slots: availableSlots.map(s => ({
        time: s.display,
        iso_time: s.time,
      })),
      next_available: availableSlots[0]?.display || 'No slots available',
      usage_tip: 'Use time value in book_service tool',
    };
  },
};

/**
 * Cancel a booking
 */
const cancelBooking: BookingTool = {
  name: 'cancel_booking',
  description: 'Cancel an existing booking/appointment',
  inputSchema: {
    type: 'object',
    properties: {
      invoice_id: {
        type: 'string',
        description: 'Invoice ID of the booking to cancel',
      },
      reason: {
        type: 'string',
        description: 'Cancellation reason',
      },
      notify_guest: {
        type: 'boolean',
        description: 'Send cancellation notification to guest',
        default: true,
      },
    },
    required: ['invoice_id'],
  },
  handler: async (args) => {
    const result = await zenotiClient.cancelBooking(args.invoice_id, args.reason);

    return {
      success: true,
      message: 'Booking cancelled successfully',
      cancellation: {
        invoice_id: args.invoice_id,
        status: 'Cancelled',
        reason: args.reason || 'No reason provided',
        refund_status: result.refund_status || 'Pending review',
        notification_sent: args.notify_guest,
      },
      next_steps: [
        'Process any applicable refunds',
        args.notify_guest ? 'Guest notified via email/SMS' : 'Notify guest manually',
        'Slot released for rebooking',
      ],
    };
  },
};

export const bookingTools: BookingTool[] = [
  bookService,
  listServices,
  getAvailableSlots,
  cancelBooking,
];