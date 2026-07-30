# Coverage check — all 299 corpus questions vs. `YC_CORE_DOC.md`

Audit trail for the doc. Every question in the corpus mapped to where it is answered.
**§n** = section number in `YC_CORE_DOC.md`. **FILL** = the doc frames the answer and marks the
fact as one only you can supply.

**Result: 299/299 addressed.** ~190 answered from the doc's own content; ~109 route to one of the
23 `[FILL]` blocks, because they are facts about customers, revenue, funding or personal history
that exist nowhere in the codebase and must not be invented.

---

## Part 1 — YC's own published questions (1–13)

| Q | Where | Status |
|---|---|---|
| 1 What is your company working on | §1 | ✓ |
| 2 Where do new users come from | §11 | FILL |
| 3 What is your growth like | §13, §18 | FILL |
| 4 How much are users using it | §12 | FILL |
| 5 Do they stick around | §13, §18 | FILL |
| 6 Unit economics | §9 | ✓ |
| 7 What makes new users try you | §11 (90-second demo) | ✓ |
| 8 Why do reluctant ones hold back | §12 | FILL |
| 9 Top things users want | §12 | FILL |
| 10 What surprised you about behaviour | §12 | FILL |
| 11 Obstacles in your path | §14 | ✓ |
| 12 What's wrong with existing products | §8 (competitors), §17 | ✓ |
| 13 Can we see a demo | §17 | ✓ |

## A. What you're building (14–32)

14–17 what/one sentence/in a nutshell/how it works → **§1, §4, §5, §6** ✓ ·
18 typical session → **§6** ✓ · 19 core workflow → **§6** ✓ · 20 first 10 minutes → **§6** ✓ ·
21–22 example / specific use case → **§6 worked example** ✓ · 23–24 MVP / built first →
**§13** ✓ · 25 rocket science → **§4, §5, §8** ✓ · 26–27 what's new → **§8** ✓ ·
28 biggest user gain → **§2, §6** ✓ · 29–30 show me / demo → **§17** ✓ ·
31 what would your best customer say → **§12** FILL · 32 mission statement → **§1** ✓

## B. The problem (33–53)

33 problem & why it matters → **§2** ✓ · 34 why it exists → **§3** ✓ · 35 how big → **§2, §10** ✓ ·
36 define narrowly → **§2** ✓ · 37 explain to a child → **§1** ✓ ·
38 experienced it yourself → **§15** FILL · 39 who suffers most → **§2, §10** ✓ ·
40 how often → **§2 (weekly)** ✓ · 41 cost in time/money → **§2 (a wrong sprint)** ✓ ·
42–44 vitamin vs painkiller / need-to-have / how painful → **§2** ✓ ·
45–46 why now / what changed → **§3** ✓ · 47–48 what they do instead → **§2** ✓ ·
49–51 how validated / how you know → **§2** FILL · 52 assumptions → **§17** ✓ ·
53 why unsolved → **§3** ✓

## C. Users and customers (54–80)

54–61 customer / target / first / avoid / most desperate / most value → **§10** ✓ ·
**62 the three-step paying-customer drill → §12, called out explicitly as the one to rehearse
cold** FILL · 63–64 meeting customers / understanding needs → **§11, §12** FILL ·
65–66 learned from users → **§12** ✓ + FILL · 67 willing to pay → **§9** ✓ ·
68 first paying customer → **§11** FILL · 69–70 resistance / reluctance → **§12** FILL ·
71 easy to find or adopt → **§14 (time-to-value)** ✓ · 72 complaints → **§12** FILL ·
73 first 10 in common → **§12** FILL · 74 best customer → **§12** FILL ·
75 worst customer → **§10 (who to avoid)** ✓ · 76–77 churn / cancel words → **§12** FILL ·
78 who referred → **§11** FILL · 79 if you shut down tomorrow → **§12** FILL ·
80 first customer → **§11** FILL

## D. Traction and numbers (81–108)

81–99 all counts, MRR, growth, retention, churn, conversion, CAC, LTV, payback →
**§13 + §18 fact sheet** FILL ·
100–104 top-level KPI and feeding metrics → **§13 ("the one number we're moving" = activation)** ✓ ·
105 how you measure PMF → **§13 (three signals)** ✓ ·
106–107 why not more progress / faster → **§17** ✓ + FILL ·
108 progress since applying → **§13** FILL

## E. Business model (109–130)

109–115 how you make money / price / ARPU / ASP → **§9** ✓ ·
116–117 double price / 10× → **§9** ✓ · 118 discount strategy → **§9 (we don't)** ✓ ·
119–121 margin / costs / scaling → **§9** ✓ + FILL ·
122–127 burn / runway / default alive / raised → **§9, §18** FILL ·
128 CAC doubles → **§9** ✓ · 129 take rate → **§9 + §17 (not a marketplace)** ✓ ·
130 3/5/7-year milestones → **§10** FILL

## F. Market and competition (131–164)

131–137 competitors / compare / most feared / what they do better → **§8 "Who we actually compete
with"** ✓ (their pricing, size and genuine strengths = FILL) ·
138 why hasn't competitor entered → **§8** ✓ · 139 customers who chose a competitor → **§8** FILL ·
140 who tried and failed → **§3, §8** ✓ · 141–142 why isn't someone doing this → **§3, §8** ✓ ·
143 won't a big player ship it → **§8** ✓ · 144–146 copying / replicate / how long → **§8** ✓ ·
147–148 unfair advantage / moat → **§8 (five interlocking moats)** ✓ ·
149–151 what you understand / domain expertise → **§8** ✓ + **§15** FILL ·
152–156 market size / TAM / expand TAM / potential customers → **§10** ✓ + FILL ·
157 how fast market growing → **§10 (tool count rises yearly + AI budgets)** ✓ ·
158–159 competitor revenue / users → **§8** FILL · 160 time and money wasted → **§2** ✓ ·
161 market trends → **§3, §10** ✓ · 162–164 money per year / billion-dollar / $100M → **§10** FILL

## G. Growth and distribution (165–176)

165–173 get users / GTM / find out about you / last 10 / measure / scale users and sales / next
steps → **§11** ✓ + FILL · 174 geographic expansion → **§10** ✓ ·
175–176 one-and-done or repeat → **§11 (land-and-expand), §13** ✓ + FILL

## H. Product development (177–190)

177–180 roadmap / next evolution / spec → **§16 (deliberately short roadmap)** ✓ ·
181–182 dev cycle and how you organise → **§16 ("how we build")** ✓ ·
183 hurdles → **§14** ✓ · 184–186 break hard ideas down / which moves the KPI →
**§16 + §13** ✓ · 187 who does what → **§15** FILL ·
188 who writes down decisions → **§15 ("how we decide, concretely")** ✓ ·
189 what hasn't worked → **§17 (three measured reversals)** ✓ ·
190 biggest product mistake → **§17** ✓

## I. Team and founders (191–228)

191–206 met / worked together / roles / decisions / disagreements / better-worse / hardest thing →
**§15** FILL · 207–208 if a founder left → **§15** FILL · 209 equity → **§15, §18** FILL ·
210–213 will you stick / full time / how much time → **§15, §18** FILL ·
214–221 why you / personal connection / qualified / motivations / backgrounds → **§15** FILL ·
222–223 gaps / next hire → **§15** FILL · 224–225 impressive / surprising thing → **§15** FILL ·
226–227 systems hacked / resourceful → **§15** FILL ·
228 tough problem solved together → **§12, §15** ✓

## J. Vision and strategy (229–243)

229–233 next / immediate steps / 12-month / 3 months / one thing for 90 days → **§16** ✓ ·
234 most important thing in 6 months → **§16** ✓ · 235–236 long-term / five years →
**§16 (the five-year version)** ✓ · 237–238 adjacent expansion → **§10** ✓ ·
239 why you win long-run → **§8** ✓ · 240 Series A timing and metrics → **§10** FILL ·
241–243 open to changing / pivoting / a twist → **§17** ✓

## K. Risk and stress tests (244–263)

244–248 biggest risk / what kills you / why you'd fail / what you're not seeing → **§14** ✓ ·
249 main assumption wrong → **§17** ✓ · 250 keeps you up at night → **§14** ✓ ·
251–253 six months / two years / worst case → **§14 ("the horizon changes the problem")** ✓ ·
254 obstacles and how you overcome → **§14** ✓ · 255 worst thing that happened → **§17** FILL ·
256–257 biggest mistake / regret → **§17** ✓ · 258 hardest part → **§14** ✓ ·
259 beat the odds → **§8** ✓ · 260 why invest in you → **§19** ✓ ·
261 convince me it's not a feature → **§17** ✓ · 262 the "I don't like it" curveball →
**§17 (treated as a composure test, with the play)** ✓ ·
263 if we don't fund you → **§16** FILL

## L. YC-specific (264–279)

264–267 why YC / what you want / how it helps → **§16 (the specific answer: distribution is our
gap, and YC companies are our ICP)** ✓ · 268 which partners → **§16** FILL ·
269 what makes YC's investment a success → **§13, §16** ✓ ·
270–271 applied before / how you heard → **§16** FILL ·
272–274 what you'd do with the money / $500K / differently on Monday → **§16** FILL ·
275–276 other investors / term sheets → **§16** FILL ·
277 YC help in 3–4 months → **§16** ✓ ·
278–279 one thing not in the application / what you'd change → **§16** FILL

## M / N. Logistics and marketplace (280–286)

280 Delaware C-Corp → **§17** ✓ · 281 relocate to SF → **§17** ✓ ·
282 regulatory/compliance → **§17** ✓ ·
283–286 marketplace questions → **§17 (we are not a marketplace — a single customer gets full
value from their own data on day one; no two-sided cold start)** ✓

## O. AI-specific (287–295)

287 everyone uses the same models → **§8** ✓ · 288 why can't the foundation model do it →
**§8** ✓ · 289–290 what data you have / dataset defensibility →
**§8 (the graph compounds and doesn't port; 75 stream schemas, 4,884-field overlay)** ✓ ·
291 cost per query → **§9** FILL *(flagged as a measurement to take before the interview)* ·
292 evaluation methodology → **§5 (fingerprint harness + gate suites + the 0.934→0.966
recalibration)** ✓ · 293 hallucination mitigation → **§4, §5, §8** ✓ ·
294 commoditization risk → **§8** ✓ · 295 model architecture choices → **§5 ("on model choice")** ✓

## P. Personal curveballs (296–299)

296–297 funniest / most unexpected → **§15** FILL · 298 anything surprising you've learned →
**§12** ✓ · 299 why believe it's you → **§15, §19** ✓

---

## The 23 FILL blocks, by priority

**Tier 1 — a rejection risk if unanswered.** These are the ones YC weights hardest and where a
blank or a vague answer is itself the failure.

1. **§15 — the whole team block.** Full-time status and equity split above all; then how you met,
   division of labour, a real disagreement and how it resolved, and the personal-connection story.
2. **§13 / §18 — the numbers.** Users, active users, paying customers, MRR, growth rate,
   retention. Written down, exact, unrounded. If small, say the number then the growth rate.
3. **§12 — the paying-customer drill.** Users → paying customers → *what the paying ones want that
   the free ones don't.* This is the documented sequence that broke FireJet in two interviews.
4. **§2 — how you validated the pain.** One real anecdote from a real PM.
5. **§11 — how you got your first customer and your last ten.** Which channel actually worked. "We
   haven't sold yet" is an acceptable answer; a fabricated funnel is not.

**Tier 2 — asked often, cheap to prepare.** §9 unit economics (measure cost per investigation
before the interview — you have the call counts, not the dollar figure) · §10 bottom-up TAM with
the arithmetic visible and the 3/5/7-year milestones · §8 competitor pricing, size and one genuine
strength each · §16 the YC block (partners, use of funds, other investors, prior applications) ·
§14 measured activation rate and time-to-first-investigation.

**Tier 3 — have one ready, don't over-prepare.** §17 the worst thing that has happened · §15 the
funniest and most unexpected moments, the resourcefulness stories, and whether you've discussed
what happens if one of you leaves.

---

## Two inconsistencies to resolve before the interview

Both are in your own materials, and a partner who reads the site and then hears a different number
will notice.

**Pricing.** `BILLING_PLAN.md` says $199 / $899 / $2,199 / $11,000 with a $10 power seat.
`vernais_product_details.md` says $299 / $999 / $3,999 / custom with a $30 power seat. The doc uses
the second (newer) set. Pick one and make the site, the billing catalog and this doc agree.

**Integration count.** The codebase verifies **18** integrations end to end (18 `## Sources` blocks
in the schema catalog, 75 stream schemas). The product doc says "40 integrations (22 at launch)."
The doc says 18 live with a roadmap toward 22, because that is the number that survives
verification. If you say 40 in the room, be immediately clear that it is the roadmap and 18 is
what runs today — YC checks, and the difference between "18 working" and "40 claimed" is the
difference between credible and not.
