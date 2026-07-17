// app/api/webhooks/paystack/route.ts
// Owner: this file owns verifying Paystack events and confirming payments/referrals.
// This is the ONLY place that should write "paid" status to payments/referrals â€”
// never trust a client-side "payment succeeded" call.

import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import { onReferralPaymentConfirmed, onReferralRefunded } from "@/lib/referrals";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY! // service role - server only, bypasses RLS
);

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get("x-paystack-signature");

  // Verify this actually came from Paystack, not a spoofed request.
  const expectedSignature = crypto
    .createHmac("sha512", process.env.PAYSTACK_SECRET_KEY!)
    .update(rawBody)
    .digest("hex");

  if (signature !== expectedSignature) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  const event = JSON.parse(rawBody);

  if (event.event === "charge.success") {
    const { userId, referralCode } = event.data.metadata ?? {};
    const reference = event.data.reference;
    const amountGBPEquivalent = event.data.amount / 100; // stored in kobo, convert back

    // 1. Record the payment as confirmed
    await supabase.from("payments").upsert(
      {
        user_id: userId,
        amount_gbp: amountGBPEquivalent,
        status: "confirmed",
        paystack_reference: reference,
      },
      { onConflict: "paystack_reference" }
    );

    // 2. If this user was referred, flip that referral to "paid"
    if (referralCode) {
      const { data: referralRow } = await supabase
        .from("referrals")
        .select("*")
        .eq("referred_user_id", userId)
        .single();

      if (referralRow && referralRow.status !== "paid") {
        const updated = onReferralPaymentConfirmed([referralRow], referralRow.id)[0];

        await supabase
          .from("referrals")
          .update({ status: updated.status, paid_at: updated.paidAt })
          .eq("id", referralRow.id);

        // 3. Re-check tiers for the referrer and top up wallet if the
        //    3-paid-referral threshold was just crossed (see lib/referrals.ts)
        const { data: allReferralsForReferrer } = await supabase
          .from("referrals")
          .select("*")
          .eq("referrer_id", referralRow.referrer_id);

        const paidCount = (allReferralsForReferrer ?? []).filter(
          (r) => r.status === "paid"
        ).length;

        if (paidCount === 3) {
          // Crossed the threshold exactly now â€” credit the Â£15 once.
          await supabase.rpc("increment_wallet_balance", {
            target_user_id: referralRow.referrer_id,
            amount: 15,
          });
        }
      }
    }
  }

  if (event.event === "charge.dispute.create" || event.event === "refund.processed") {
    const reference = event.data.reference;
    await supabase
      .from("payments")
      .update({ status: "refunded" })
      .eq("paystack_reference", reference);
    // Clawback logic for referral credit goes here if needed â€” see
    // onReferralRefunded in lib/referrals.ts for the state transition.
  }

  return NextResponse.json({ received: true });
}

