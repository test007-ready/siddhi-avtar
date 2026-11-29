import { NextRequest, NextResponse } from 'next/server';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export const runtime = 'edge';

let _sb: SupabaseClient | null | undefined;

function getSupabase(): SupabaseClient | null {
  if (_sb !== undefined) return _sb;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !key) {
    _sb = null;
    return null;
  }

  _sb = createClient(url, key);
  return _sb;
}

export async function POST(req: NextRequest) {
  try {
    const { name, businessName, phone, industry, serviceInterest, transcript } =
      await req.json();

    const cleanPhone = (phone || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone.length < 10) {
      return NextResponse.json(
        { error: 'Valid 10-digit number required', success: false },
        { status: 400 },
      );
    }

    const supabase = getSupabase();

    // A lead that was never written is a lost customer, not a success. Log the full record so the
    // number stays recoverable from host logs, then tell the truth to the caller.
    console.log(
      '[LeadAttempt]',
      JSON.stringify({
        persisted: Boolean(supabase),
        phone: cleanPhone,
        name: name || 'Indian Founder',
        businessName: businessName || 'Not Specified',
        industry: industry || 'General Inquiry',
        serviceInterest: serviceInterest || null,
      }),
    );

    if (!supabase) {
      console.warn('[Lead] Supabase not configured — lead NOT persisted');
      return NextResponse.json(
        {
          success: false,
          persisted: false,
          error: 'Lead storage is not configured on this deployment.',
        },
        { status: 503 },
      );
    }

    const { data, error } = await supabase
      .from('avatar_leads')
      .insert([
        {
          lead_name: name || 'Indian Founder',
          business_name: businessName || 'Not Specified',
          business_type: industry || 'General Inquiry',
          phone: cleanPhone,
          service_interest: serviceInterest || null,
          conversation_transcript: transcript || [],
          ip_location:
            req.headers.get('x-vercel-ip-city') || 'Madhya Pradesh',
          status: 'new',
        },
      ])
      .select();

    if (error) throw error;

    return NextResponse.json({ success: true, leadId: data[0].id });
  } catch (err: any) {
    console.error('[Lead API Error]', err.message);
    return NextResponse.json(
      { error: err.message, success: false },
      { status: 500 },
    );
  }
}
