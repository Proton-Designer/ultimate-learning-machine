/**
 * Made-up pairs of ideas for choosing and checking the word limit of the concept map (card F3). SAME = two books saying one idea in different words;
 * DIFFERENT = ideas that only sound alike and must stay apart. The limit was chosen on the TUNING sets only; the HELD_OUT sets were written at the same
 * time, before any score was computed, and were only measured. All were written by one author: real books will differ.
 */
export type Pair = readonly [titleA: string, claimA: string, titleB: string, claimB: string];

export const TUNING_SAME: readonly Pair[] = [
  ["Anchor first", "The first number on the table pulls the final price toward it.", "Put the first number down", "Whoever names the first number pulls the final price toward it."],
  ["Sell the outcome", "Customers buy the result they want, not the product features.", "Sell results, not features", "People buy the outcome they want rather than the product's features."],
  ["Space your practice", "Spreading study sessions over days beats cramming them into one.", "Spaced practice beats cramming", "Study spread across several days is remembered better than one cramming session."],
  ["Retrieval beats rereading", "Pulling an idea out of memory strengthens it more than reading it again.", "Test yourself instead of rereading", "Recalling an idea from memory strengthens it more than reading the page again."],
  ["Raise your prices", "Most small firms charge too little and a higher price loses fewer customers than they fear.", "Charge more than feels comfortable", "Small firms usually charge too little; raising the price loses fewer customers than feared."],
  ["Make it obvious", "Habits stick when the cue for them is placed where you cannot miss it.", "Design the cue", "A habit sticks when you put its cue somewhere you cannot miss."],
  ["Write the plan as if-then", "Deciding in advance when and where you will act makes follow-through far more likely.", "Use if-then plans", "People follow through far more often when they decide ahead of time when and where they will act."],
  ["Ask open questions", "Questions that start with how or what get the other side talking and reveal their constraints.", "Open questions reveal constraints", "Asking how and what questions gets the other side talking and shows their limits."],
  ["Do things that don't scale", "Early on, win customers one by one by hand before automating.", "Recruit your first users by hand", "At the start, win each customer manually before you automate anything."],
  ["Cut the sunk cost", "Money already spent should not decide what you do next.", "Ignore sunk costs", "What you have already spent should not drive your next decision."],
  ["Focus on the constraint", "A system moves only as fast as its slowest step, so improve that step first.", "Fix the bottleneck first", "Throughput is set by the slowest step in a process; improve the bottleneck before anything else."],
  ["Sleep locks in learning", "Memory of new material consolidates during sleep after study.", "Sleep after studying", "New material is consolidated into memory while you sleep after learning it."],
];

export const TUNING_DIFFERENT: readonly Pair[] = [
  ["Anchor first", "The first number on the table pulls the final price toward it.", "Let them go first", "Letting the other side name the first number shows what they expect before you commit."],
  ["Raise your prices", "A higher price signals quality and loses fewer customers than you fear.", "Lower your prices to enter", "A lower price wins the first customers in a market you have not entered."],
  ["Space your practice", "Spreading study sessions over days beats cramming them into one.", "Interleave your practice", "Mixing different problem types in one study session beats drilling one type."],
  ["Ask open questions", "Questions that start with how or what get the other side talking.", "Ask closed questions to finish", "Yes or no questions get the other side to commit at the end of a talk."],
  ["Hire slowly", "Taking longer to hire avoids costly wrong people.", "Fire quickly", "Removing a wrong hire fast limits the cost to the team."],
  ["Sell to existing customers", "It costs far less to sell more to a current customer than to find a new one.", "Find new customers", "A business that only sells to current customers stops growing."],
  ["Focus on the constraint", "A system moves only as fast as its slowest step, so improve that step first.", "Keep slack in the system", "A system with no spare capacity slows to a crawl when anything varies."],
  ["Set goals", "Specific goals focus effort better than vague ones.", "Build systems", "Daily systems produce results more reliably than goals alone."],
  ["Praise effort", "Praising effort keeps people trying after they fail.", "Praise talent sparingly", "Praising talent makes people avoid hard tasks where they might fail."],
  ["Anchor high", "Open a negotiation with a high first offer to pull the price up.", "Anchor low", "Open a negotiation with a low first offer to pull the price down."],
  ["Ship early", "Release early to learn from real users before building more.", "Ship when it is right", "Release only when the product is polished, because first impressions last."],
  ["Say no to most requests", "Turning down most requests protects time for the few that matter.", "Say yes early in your career", "Accepting most requests early on shows you which work matters."],
];

export const HELD_OUT_SAME: readonly Pair[] = [
  ["Measure before you change", "Record the current numbers first so you can tell whether a change helped.", "Take a baseline", "Note today's figures before changing anything, or you cannot tell if it helped."],
  ["Name the emotion", "Saying out loud what the other person seems to feel calms them down.", "Label feelings", "Putting a name on what someone seems to be feeling lowers its intensity."],
  ["Keep a small batch", "Working in small batches shows mistakes sooner and wastes less.", "Small batches expose errors early", "When work moves in small batches, errors show up sooner and less is wasted."],
  ["Pay yourself first", "Move savings out as soon as money arrives, before any spending.", "Save before you spend", "Transfer your savings the moment income arrives, ahead of other spending."],
  ["Reduce friction", "Every extra step between you and a habit makes you less likely to do it.", "Make good habits easy", "Removing steps that stand between you and a habit makes you more likely to do it."],
  ["Social proof", "People copy what others like them are doing when unsure.", "We follow the crowd", "When uncertain, people look at what similar others do and copy it."],
  ["Reciprocity", "A small favour first makes people feel they owe you one.", "Give before you ask", "Doing someone a small favour first creates a sense of obligation to return it."],
  ["Scarcity raises desire", "Things seem more valuable when they are limited or running out.", "People want what is running out", "An item looks more valuable once it is limited in supply."],
  ["Explain it simply", "If you cannot explain an idea in plain words, you have not understood it yet.", "The plain words test", "You do not really understand an idea until you can explain it in simple words."],
  ["Protect deep work", "Long uninterrupted blocks produce better thinking than fragmented time.", "Block time for focus", "Hours without interruption give better thinking than time broken into pieces."],
  ["Talk to customers about their past", "Ask what they did last time, not what they would do someday.", "Ask about real behaviour", "Questions about what a customer actually did beat questions about what they might do."],
  ["Compounding", "Small steady gains build on each other into large results over long periods.", "Small gains compound", "Tiny consistent improvements stack on one another and become big over years."],
];

export const HELD_OUT_DIFFERENT: readonly Pair[] = [
  ["Measure before you change", "Record the current numbers first so you can tell whether a change helped.", "Measure only what you will act on", "Tracking numbers you never act on wastes attention."],
  ["Small batches", "Working in small batches shows mistakes sooner and wastes less.", "Batch your email", "Answering email in a few batches a day protects focus."],
  ["Scarcity raises desire", "Things seem more valuable when they are limited.", "Scarcity narrows thinking", "People short of money or time focus so hard on the shortage that they plan poorly."],
  ["Social proof", "People copy what others do when they are unsure.", "Pluralistic ignorance", "In a group each person may privately doubt what everyone appears to accept."],
  ["Pay yourself first", "Move savings out as soon as money arrives.", "Pay debts first", "Move money to the highest interest debt as soon as it arrives."],
  ["Reduce friction for good habits", "Fewer steps make a habit more likely.", "Add friction to bad habits", "More steps make a habit less likely."],
  ["Give feedback fast", "Feedback given soon after the work helps people correct it.", "Take time before giving criticism", "Waiting before you criticise stops anger shaping what you say."],
  ["Delegate outcomes", "Hand over the result you want and let the person choose the method.", "Delegate methods to beginners", "Give a new person the exact steps until they can choose their own."],
  ["The customer is not you", "Your own taste is a poor guide to what buyers want.", "Build for yourself", "Your own problem is a good guide to what to build."],
  ["Cash flow over profit", "A profitable firm can still die if cash arrives too late.", "Profit over growth", "Growth that never turns a profit can kill a firm."],
  ["Practise under pressure", "Rehearsing with stress prepares you to perform under stress.", "Learn without pressure", "New skills are learned best when stakes are low."],
  ["The first draft is for you", "Write the first draft to find out what you think.", "The final draft is for the reader", "Rewrite the last draft so the reader understands it."],
];
