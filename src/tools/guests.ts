/**
 * Guest Management Tools
 * Tools for creating, searching, and updating guest profiles
 */

import { zenotiClient } from '../zenoti-client.js';

export interface GuestTool {
  name: string;
  description: string;
  inputSchema: any;
  handler: (args: any) => Promise<any>;
}

/**
 * Search for guests
 */
const searchGuests: GuestTool = {
  name: 'search_guests',
  description: 'Search for guests by name, email, or phone. Returns fuzzy matches.',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Search query (name, email, or phone)',
      },
      limit: {
        type: 'number',
        description: 'Maximum results to return (default: 10)',
        default: 10,
      },
      exact_match: {
        type: 'boolean',
        description: 'Require exact match (default: false for fuzzy matching)',
        default: false,
      },
    },
    required: ['query'],
  },
  handler: async (args) => {
    const response = await zenotiClient.searchGuests(args.query, 1, args.limit || 10);
    const guests = response.guests || [];

    if (guests.length === 0) {
      return {
        found: 0,
        message: `No guests found matching: ${args.query}`,
        suggestions: [
          'Try partial name or email',
          'Check spelling',
          'Use create_guest to add new guest',
        ],
      };
    }

    // Format results
    const formattedGuests = guests.map((guest: any) => ({
      id: guest.id,
      name: `${guest.first_name} ${guest.last_name}`,
      email: guest.email || 'No email',
      phone: guest.phone || 'No phone',
      member_since: guest.created_date ? new Date(guest.created_date).toLocaleDateString() : 'Unknown',
      last_visit: guest.last_visit_date ? new Date(guest.last_visit_date).toLocaleDateString() : 'Never',
      loyalty_points: guest.loyalty_points || 0,
      notes: guest.notes?.substring(0, 100),
    }));

    // If exact match requested, filter further
    if (args.exact_match) {
      const exactMatches = formattedGuests.filter((g: any) =>
        g.email.toLowerCase() === args.query.toLowerCase() ||
        g.phone === args.query ||
        g.name.toLowerCase() === args.query.toLowerCase()
      );

      if (exactMatches.length === 0) {
        return {
          found: 0,
          message: 'No exact matches found',
          partial_matches: formattedGuests.length,
          suggestions: ['Remove exact_match flag for fuzzy results'],
        };
      }

      return {
        found: exactMatches.length,
        guests: exactMatches,
        match_type: 'exact',
      };
    }

    return {
      found: formattedGuests.length,
      guests: formattedGuests,
      match_type: 'fuzzy',
      usage_tip: 'Use guest ID from results for bookings and appointments',
    };
  },
};

/**
 * Create a new guest
 */
const createGuest: GuestTool = {
  name: 'create_guest',
  description: 'Create a new guest profile. Always search first to avoid duplicates.',
  inputSchema: {
    type: 'object',
    properties: {
      first_name: {
        type: 'string',
        description: 'Guest first name',
      },
      last_name: {
        type: 'string',
        description: 'Guest last name',
      },
      email: {
        type: 'string',
        description: 'Email address',
      },
      phone: {
        type: 'string',
        description: 'Phone number (include country code for international)',
      },
      gender: {
        type: 'string',
        enum: ['Male', 'Female', 'Other', 'Prefer not to say'],
        description: 'Guest gender',
      },
      date_of_birth: {
        type: 'string',
        format: 'date',
        description: 'Date of birth (YYYY-MM-DD)',
      },
      address: {
        type: 'object',
        properties: {
          address_1: { type: 'string' },
          address_2: { type: 'string' },
          city: { type: 'string' },
          state: { type: 'string' },
          zip_code: { type: 'string' },
          country: { type: 'string' },
        },
      },
      preferences: {
        type: 'object',
        properties: {
          receive_emails: { type: 'boolean', default: true },
          receive_sms: { type: 'boolean', default: true },
          preferred_therapist: { type: 'string' },
          allergies: { type: 'string' },
          medical_conditions: { type: 'string' },
        },
      },
      notes: {
        type: 'string',
        description: 'Additional notes about the guest',
      },
    },
    required: ['first_name', 'last_name'],
    oneOf: [
      { required: ['email'] },
      { required: ['phone'] },
    ],
  },
  handler: async (args) => {
    // Check for existing guest first
    const searchQuery = args.email || args.phone || `${args.first_name} ${args.last_name}`;
    const existingSearch = await zenotiClient.searchGuests(searchQuery, 1, 5);

    if (existingSearch.guests && existingSearch.guests.length > 0) {
      // Check for exact match
      const exactMatch = existingSearch.guests.find((g: any) =>
        (args.email && g.email?.toLowerCase() === args.email.toLowerCase()) ||
        (args.phone && g.phone === args.phone)
      );

      if (exactMatch) {
        return {
          success: false,
          message: 'Guest already exists',
          existing_guest: {
            id: exactMatch.id,
            name: `${exactMatch.first_name} ${exactMatch.last_name}`,
            email: exactMatch.email,
            phone: exactMatch.phone,
          },
          suggestion: 'Use existing guest ID for bookings or update_guest to modify',
        };
      }

      // Warn about potential duplicates
      const warning = `Found ${existingSearch.guests.length} similar guest(s). Creating new guest anyway.`;
      console.warn(warning);
    }

    // Create the guest
    const guestData = {
      center_id: process.env.ZENOTI_CENTER_ID,
      first_name: args.first_name,
      last_name: args.last_name,
      email: args.email,
      phone: args.phone,
      gender: args.gender,
      date_of_birth: args.date_of_birth,
      address_info: args.address,
      preferences: {
        receive_transactional_email: args.preferences?.receive_emails ?? true,
        receive_transactional_sms: args.preferences?.receive_sms ?? true,
        receive_marketing_email: args.preferences?.receive_emails ?? false,
        receive_marketing_sms: args.preferences?.receive_sms ?? false,
      },
      notes: args.notes,
      referral_source: 'Online',
      custom_fields: {
        preferred_therapist: args.preferences?.preferred_therapist,
        allergies: args.preferences?.allergies,
        medical_conditions: args.preferences?.medical_conditions,
      },
    };

    const newGuest = await zenotiClient.createGuest(guestData);

    return {
      success: true,
      message: 'Guest created successfully',
      guest: {
        id: newGuest.id,
        name: `${newGuest.first_name} ${newGuest.last_name}`,
        email: newGuest.email || 'Not provided',
        phone: newGuest.phone || 'Not provided',
        member_number: newGuest.member_number,
        created: new Date().toISOString(),
      },
      next_steps: [
        'Guest can now book appointments',
        'Send welcome email if opted in',
        'Set up loyalty program enrollment',
      ],
      usage_tip: `Use guest ID '${newGuest.id}' for bookings`,
    };
  },
};

/**
 * Update guest information
 */
const updateGuest: GuestTool = {
  name: 'update_guest',
  description: 'Update existing guest profile information',
  inputSchema: {
    type: 'object',
    properties: {
      guest_id: {
        type: 'string',
        description: 'Guest ID to update',
      },
      updates: {
        type: 'object',
        description: 'Fields to update',
        properties: {
          first_name: { type: 'string' },
          last_name: { type: 'string' },
          email: { type: 'string' },
          phone: { type: 'string' },
          gender: { type: 'string' },
          date_of_birth: { type: 'string' },
          address: {
            type: 'object',
            properties: {
              address_1: { type: 'string' },
              address_2: { type: 'string' },
              city: { type: 'string' },
              state: { type: 'string' },
              zip_code: { type: 'string' },
            },
          },
          preferences: {
            type: 'object',
            properties: {
              receive_emails: { type: 'boolean' },
              receive_sms: { type: 'boolean' },
            },
          },
          notes: { type: 'string' },
        },
      },
    },
    required: ['guest_id', 'updates'],
  },
  handler: async (args) => {
    // Prepare update data
    const updateData: any = {};

    // Map updates to Zenoti format
    if (args.updates.first_name) updateData.first_name = args.updates.first_name;
    if (args.updates.last_name) updateData.last_name = args.updates.last_name;
    if (args.updates.email) updateData.email = args.updates.email;
    if (args.updates.phone) updateData.phone = args.updates.phone;
    if (args.updates.gender) updateData.gender = args.updates.gender;
    if (args.updates.date_of_birth) updateData.date_of_birth = args.updates.date_of_birth;
    if (args.updates.notes) updateData.notes = args.updates.notes;

    if (args.updates.address) {
      updateData.address_info = args.updates.address;
    }

    if (args.updates.preferences) {
      updateData.preferences = {
        receive_transactional_email: args.updates.preferences.receive_emails,
        receive_transactional_sms: args.updates.preferences.receive_sms,
      };
    }

    const result = await zenotiClient.updateGuest(args.guest_id, updateData);

    return {
      success: true,
      message: 'Guest updated successfully',
      guest_id: args.guest_id,
      updated_fields: Object.keys(args.updates),
      timestamp: new Date().toISOString(),
    };
  },
};

/**
 * Get guest details
 */
const getGuestDetails: GuestTool = {
  name: 'get_guest_details',
  description: 'Get comprehensive details about a specific guest',
  inputSchema: {
    type: 'object',
    properties: {
      guest_id: {
        type: 'string',
        description: 'Guest ID',
      },
      include_history: {
        type: 'boolean',
        description: 'Include appointment history',
        default: false,
      },
      include_memberships: {
        type: 'boolean',
        description: 'Include membership details',
        default: false,
      },
    },
    required: ['guest_id'],
  },
  handler: async (args) => {
    const guest = await zenotiClient.getGuest(args.guest_id);

    const details: any = {
      profile: {
        id: guest.id,
        name: `${guest.first_name} ${guest.last_name}`,
        email: guest.email || 'Not provided',
        phone: guest.phone || 'Not provided',
        gender: guest.gender || 'Not specified',
        date_of_birth: guest.date_of_birth || 'Not provided',
        member_since: guest.created_date ? new Date(guest.created_date).toLocaleDateString() : 'Unknown',
      },
      contact: {
        address: guest.address_info || {},
        preferences: {
          emails: guest.preferences?.receive_transactional_email ?? true,
          sms: guest.preferences?.receive_transactional_sms ?? true,
        },
      },
      loyalty: {
        points: guest.loyalty_points || 0,
        tier: guest.loyalty_tier || 'Standard',
        lifetime_spent: guest.lifetime_spent || 0,
      },
      stats: {
        total_visits: guest.total_visits || 0,
        last_visit: guest.last_visit_date || 'Never',
        no_shows: guest.no_show_count || 0,
        cancellations: guest.cancellation_count || 0,
      },
      notes: guest.notes || 'No notes',
    };

    // Add appointment history if requested
    if (args.include_history && guest.id) {
      try {
        const appointments = await zenotiClient.listAppointments({
          startDate: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString().split('T')[0], // Last 90 days
          guestId: guest.id,
        });
        details.recent_appointments = appointments.appointments?.slice(0, 5).map((apt: any) => ({
          date: new Date(apt.start_time).toLocaleDateString(),
          service: apt.service_name,
          therapist: apt.therapist_name,
          status: apt.status,
        }));
      } catch (error) {
        details.recent_appointments = 'Unable to fetch';
      }
    }

    // Add membership info if requested
    if (args.include_memberships) {
      details.memberships = guest.memberships || [];
      details.packages = guest.packages || [];
    }

    return details;
  },
};

/**
 * Get guest appointment history
 */
const getGuestAppointments: GuestTool = {
  name: 'get_guest_appointments',
  description: 'Get appointment history for a specific guest',
  inputSchema: {
    type: 'object',
    properties: {
      guest_id: {
        type: 'string',
        description: 'Guest ID',
      },
      status: {
        type: 'string',
        enum: ['all', 'confirmed', 'completed', 'cancelled', 'no_show'],
        description: 'Filter by appointment status',
        default: 'all',
      },
      days_back: {
        type: 'number',
        description: 'Number of days to look back (default: 90)',
        default: 90,
      },
      limit: {
        type: 'number',
        description: 'Maximum appointments to return',
        default: 20,
      },
    },
    required: ['guest_id'],
  },
  handler: async (args) => {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - (args.days_back || 90));

    const params: any = {
      startDate: startDate.toISOString().split('T')[0],
      endDate: new Date().toISOString().split('T')[0],
      guestId: args.guest_id,
    };

    // Map status filter
    const statusMap: Record<string, number> = {
      confirmed: 1,
      completed: 2,
      cancelled: 3,
      no_show: 4,
    };

    if (args.status && args.status !== 'all') {
      params.status = statusMap[args.status];
    }

    const response = await zenotiClient.listAppointments(params);
    const appointments = response.appointments || [];

    // Format appointments
    const formatted = appointments.slice(0, args.limit || 20).map((apt: any) => ({
      id: apt.id,
      date: new Date(apt.start_time).toLocaleDateString(),
      time: new Date(apt.start_time).toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }),
      service: apt.service_name,
      therapist: apt.therapist_name || 'Not assigned',
      duration: `${apt.duration} minutes`,
      status: ['Pending', 'Confirmed', 'Completed', 'Cancelled', 'No-show'][apt.status] || 'Unknown',
      invoice_id: apt.invoice_id,
      amount: apt.amount ? `$${apt.amount}` : 'N/A',
    }));

    // Calculate statistics
    const stats = {
      total_appointments: formatted.length,
      completed: formatted.filter((a: any) => a.status === 'Completed').length,
      cancelled: formatted.filter((a: any) => a.status === 'Cancelled').length,
      no_shows: formatted.filter((a: any) => a.status === 'No-show').length,
      upcoming: formatted.filter((a: any) => new Date(a.date) >= new Date()).length,
    };

    return {
      guest_id: args.guest_id,
      period: `Last ${args.days_back} days`,
      stats,
      appointments: formatted,
      usage_tip: 'Use appointment IDs for check-in or status updates',
    };
  },
};

export const guestTools: GuestTool[] = [
  searchGuests,
  createGuest,
  updateGuest,
  getGuestDetails,
  getGuestAppointments,
];