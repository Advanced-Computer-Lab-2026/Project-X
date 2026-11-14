// FR83/87/91/92 integration boundary. Graduation planning must consume a
// student-and-term-specific allowance activated by payment/installment deferral,
// never infer activation from approval, wallet balance, or a request body.
// Replace this adapter when the finance team provides its authoritative reader.
// Contract: [{ termId, verified: true, extraHours: <activated additional hours> }].
// verified:true with zero hours means the provider confirmed no activated allowance.
// An empty result means unknown; standard-limit plans can still be submitted.
export async function readActivatedGraduationAllowances(_student, _calendar) {
  return [];
}
