// app/api/paystack/initialize/route.ts
// Owner: this file owns starting a Paystack transaction.
// Client calls this, gets back an authorization_url, and redirects the user to it.

import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  const { email, userId, referralCode } = await req.json();

  if (!email || !userId) {
    return NextResponse.json({ error: "email and userId are required" }, { status: 400 });
  }

  const amountKobo = Number(process.env.COURSE_PRICE_NGN) * 100;

  const response = await fetch("https://api.paystack.co/transaction/initialize", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email,
      amount: amountKobo,
      // metadata travels through Paystack and comes back on the webhook —
      // this is how we know which user and referral to credit.
      metadata: {
        userId,
        referralCode: referralCode ?? null,
      },
      callback_url: `${process.env.NEXT_PUBLIC_SITE_URL}/dashboard?payment=processing`,
    }),
  });

  const data = await response.json();

  if (!data.status) {
    return NextResponse.json({ error: data.message ?? "Paystack init failed" }, { status: 502 });
  }

  // data.data.authorization_url -> redirect the browser here to complete payment
  // data.data.reference -> store this on your pending payments row if you want to
  //                         reconcile before the webhook arrives
  return NextResponse.json({
    authorizationUrl: data.data.authorization_url,
    reference: data.data.reference,
  });
}
