# Users and test scenarios

Use **Winter 2026** unless another term is mentioned. Login details are in [Sign-in.md](Sign-in.md); the prepared accounts use `SEED_INITIAL_PASSWORD` from your local `server/.env`, except the bachelor account noted below.

## Staff

| User | Email | Scenarios |
| --- | --- | --- |
| Evaluation Administrator | `evaluation.administrator@guc.edu.eg` | Manage accounts, academic terms, catalogue and course offerings; view financial records |
| Evaluation Coordinator | `evaluation.coordinator@guc.edu.eg` | Approve/reject requests, process/reopen schedules, review graduation plans, filter reports and export CSV |
| Dr. Noura Hassan | `noura.hassan@guc.edu.eg` | Advisor for Mira, Adam, Youssef Nader, Nour and the bachelor account |
| Dr. Salma Adel | `salma.adel@guc.edu.eg` | Advisor for Tarek, Karim Samir and Salma Fouad |
| Dr. Karim Mansour | `karim.mansour@guc.edu.eg` | Advisor for Hana and Rania |
| Dr. Mariam Zaki | `mariam.zaki@guc.edu.eg` | Advisor for Ziad |
| Dr. Ahmed El-Sayed | `ahmed.elsayed@guc.edu.eg` | Advisor for Ahmed Hany and Salma Wael |

## Normal students

| User | Student ID | Email | Scenarios |
| --- | --- | --- | --- |
| Adham Mounir | `99-90002` | `adham.mounir@student.guc.edu.eg` | Group 1, processed schedule; Open swap request for Group 3 |
| Tameem Salama | `99-90001` | `tameem.salama@student.guc.edu.eg` | Group 3; matching counterpart for Adham's swap; completed/withdrawn swap history |
| basmala ali | `61-9927` | `basmala.aly@student.guc.edu.eg` | Processed schedule; separate Open swap request to withdraw |
| Layla Naeem | `99-90003` | `layla.naeem@student.guc.edu.eg` | Group 4 with three subjects: nonmatching schedule versus Adham/Tameem |

## Advising students

| User | Student ID | Email | Scenarios |
| --- | --- | --- | --- |
| Mira Salim | `64-12345` | `mira.salim@student.guc.edu.eg` | Probation; negative extra-hours/bachelor eligibility; review-ready schedule; Pending slot change; refunded/cancelled payment history |
| Adam Hany | `62-03177` | `adam.hany@student.guc.edu.eg` | Probation; incomplete draft; Pending MATH 401 removal to **approve** |
| Tarek Emad | `61-07420` | `t.emad@student.guc.edu.eg` | Incomplete draft; Pending CSEN 502 removal to **reject**; Pending extra-hours request to **approve**; slot assignment and clash checks |
| Hana Mostafa | `64-10988` | `hana.mostafa@student.guc.edu.eg` | Pending CSEN 501 removal to **withdraw as her Advisor**; Approved unpaid extra-hours request; insufficient wallet (EGP 0) |
| Rania Adel | `65-20103` | `rania.adel@student.guc.edu.eg` | Probation; no schedule; create a draft live |
| Nour Ashraf | `63-20101` | `nour.ashraf@student.guc.edu.eg` | Simulated failed gateway attempt; retry payment; sufficient demo wallet (EGP 10,000 for an EGP 2,400 request) |
| Salma Fouad | `64-20102` | `salma.fouad@student.guc.edu.eg` | Successful wallet/card payments; deferred charge; Pending financial reversal to **reject**; Pending slot change |
| Youssef Nader | `60-55555` | `youssef.test@student.guc.edu.eg` | Deferred charge; Pending financial reversal to **approve**; Pending slot change |
| Ahmed Hany | `99-10301` | `ahmed.hany@student.guc.edu.eg` | **Winter 2026:** complete valid Draft. **Spring 2027 (TEST):** Processed schedule to print/reopen. **Summer 2027:** Ready for Student Review. Also has an Accepted graduation plan |
| Karim Samir | `64-06741` | `k.samirt@student.guc.edu.eg` | Pending CSEN 702 exit-exam request to **approve**; Pending extra-hours request to **reject**; rejected exit-exam history |
| Salma Wael | `63-05570` | `salma.wael@student.guc.edu.eg` | Pending CSEN 702 exit-exam request to **reject**; Pending extra-hours request to **withdraw as her Advisor** |
| Ziad Fathy | `65-03321` | `ziad.fathy@student.guc.edu.eg` | Eligible for DMET 902 exit exam; saved graduation draft; create the exit-exam request live |
| TEST FR60 Bachelor Student | `99-60001` | `test.fr60.bachelor@student.guc.edu.eg` | Positive bachelor eligibility; valid graduation Draft; two Submitted plans for separate **accept/reject** demonstrations. Open through **Noura's account**: this student's password does not match the seed password |

## Quick test notes

- **Slot requests:** Mira, Youssef Nader and Salma Fouad provide three Pending cases for separate approval, rejection and withdrawal tests. Youssef and Salma's cases use **Spring 2027 (TEST)**.
- **Full slot:** CSEN 1001, Spring 2027 (TEST), Lecture Group 1, Saturday 15:45–17:15.
- **Conflicting slots:** CSEN 502 Tutorial and MATH 501 Lecture, Winter 2026, Monday 08:15–09:45.
- **Financial reports / FR 127:** Coordinator → Advising students → Financial records → search/filter → Export CSV.
- Pending cases change when tested. Use a different prepared case for each decision. Swap cases have a **30 November 2026** deadline.
