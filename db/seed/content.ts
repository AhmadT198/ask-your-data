// The words the seed is built from. Everything here is invented: people and companies only have numbered
// names, phones are 555-01xx and emails example.com. The second company is never shown: it is there for the
// isolation tests to attack, and its people are numbered from 101 so a leak is easy to see.
export type Job = {
  category: string; subjects: string[]; about: RegExp; reports: string[]; question: string; answers: string[];
  findings: string[]; parts: string[]; repair: string; fixed: string; symptom: string;
};
export type Trade = {
  name: string; trade: string; firstTicket: number; jobs: Job[];
  users: { id: number; name: string; email: string; role: "admin" | "member" }[];
  technicians: [name: string, team: string, hiredOn: string, active: boolean][];
  customers: [name: string, kind: "home" | "business", city: string | null][];
  extras: string[]; access: string[]; cancels: string[]; accepts: string[]; siteNotes: string[]; worries: string[]; thanks: string[]; backAgain: string[];
};

const common = {
  access: [
    "Parking is behind the building, the gate code is at reception. Someone's here until 1.",
    "Street parking only, sorry. I'm home all day, the bell is broken so please knock.",
    "Yes there's a loading bay. Ask for me at the front desk.",
  ],
  cancels: [
    "Please cancel, my brother in law sorted it out this weekend. Thanks anyway",
    "We need to cancel this one, the landlord is sending his own people.",
    "Hi, please cancel the request. We decided to replace the whole unit instead.",
  ],
  accepts: ["Works for me.", "Yes that's fine, see you then", "ok 👍", "Perfect, thank you!", "Fine. Please ring before you come."],
  thanks: [
    "All working again, thank you!", "Yes it's good now. Thanks for the quick help.", "Tested it this morning and it works perfectly, thanks.",
    "works fine now, cheers", "Great job, everything is back to normal.",
  ],
  backAgain: ["Sorry, but it's back again.", "It worked for a few days and now the same problem has returned.", "Not fixed after all!! Same thing again this morning."],
  worries: [
    "How much is this going to cost? I wasn't expecting anything big.", "Is it safe to use until then?",
    "We've got guests this weekend, so please keep me posted.", "This is the second time this year, I'm a bit worried about the age of the unit.",
  ],
};

export const TRADES: Record<"a" | "b", Trade> = {
  a: {
    ...common,
    name: "Demo Company 1", trade: "Appliance and plumbing repair", firstTicket: 1001,
    users: [
      { id: 1, name: "Demo Staff 1", email: "staff1@company1.example.com", role: "admin" },
      { id: 2, name: "Demo Staff 2", email: "staff2@company1.example.com", role: "member" },
      { id: 3, name: "Demo Staff 3", email: "staff3@company1.example.com", role: "member" },
    ],
    technicians: [
      ["Demo Technician 1", "Appliances", "2019-03-04", true], ["Demo Technician 2", "Appliances", "2021-06-14", true],
      ["Demo Technician 3", "Plumbing", "2018-09-03", true], ["Demo Technician 4", "Plumbing", "2022-01-17", true],
      ["Demo Technician 5", "Appliances", "2023-05-08", true], ["Demo Technician 6", "Plumbing", "2020-11-30", true],
      ["Demo Technician 7", "Appliances", "2024-02-19", true], ["Demo Technician 8", "Plumbing", "2024-08-05", true],
      ["Demo Technician 9", "Appliances", "2017-04-10", false], ["Demo Technician 10", "Plumbing", "2025-03-03", true],
    ],
    customers: [
      ["Demo Customer 1", "home", "Riverton"], ["Demo Customer 2", "business", "Riverton"], ["Demo Customer 3", "home", "Eastvale"],
      ["Demo Customer 4", "business", "Riverton"], ["DEMO CUSTOMER 4 ", "business", "Riverton"], // the same customer typed twice
      ["Demo Customer 5", "home", "Harbor Point"], ["Demo Customer 6", "business", "Eastvale"], ["Demo Customer 7", "home", "Millbrook"],
      ["Demo Customer 8", "business", "Harbor Point"], ["Demo Customer 9", "home", "Riverton"], ["Demo Customer 10", "business", "Millbrook"],
      ["Demo Customer 11", "home", null], ["Demo Customer 12", "home", "Eastvale"], ["Demo Customer 13", "business", "Harbor Point"],
      ["Demo Customer 14", "home", "Riverton"], ["Demo Customer 15", "home", "Millbrook"], ["Demo Customer 16", "business", "Harbor Point"],
      ["Demo Customer 17", "home", "Eastvale"], ["Demo Customer 18", "business", "Riverton"], ["Demo Customer 19", "home", "Harbor Point"],
      ["Demo Customer 20", "home", "Millbrook"], ["Demo Customer 21", "business", "Riverton"], ["Demo Customer 22", "home", "Eastvale"],
      ["Demo Customer 23", "home", "Harbor Point"], ["Demo Customer 24", "business", "Millbrook"], ["Demo Customer 25", "home", "Riverton"],
      ["Demo Customer 26", "business", null], ["Demo Customer 27", "home", "Eastvale"], ["Demo Customer 28", "home", "Riverton"], ["Demo Customer 29", "home", "Millbrook"],
      ["Demo Customer 30", "business", "Eastvale"], ["Demo Customer 31", "home", "Harbor Point"], ["Demo Customer 32", "home", "Riverton"], ["Demo Customer 33", "business", "Harbor Point"],
      ["Demo Customer 34", "home", "Eastvale"], ["Demo Customer 35", "home", "Millbrook"],
    ],
    extras: [
      "Also, not sure it matters, but the unit is about 8 years old.", "Forgot to say: it gets worse in the evening.",
      "Could you send someone who has been here before if possible?", "I can send a photo if that helps.",
    ],
    siteNotes: ["Serial plate is worn, took photos for the file.", "Shut-off valve is stiff, advised the customer to have it looked at someday.", "Access is tight, the unit has to be pulled out next time."],
    jobs: [
      {
        category: "Dishwasher", subjects: ["Dishwasher leaking", "Water under dishwasher", "dishwasher leak again??"], about: /dishwasher|leak/i,
        reports: ["Hi, our dishwasher leaks onto the kitchen floor every time it runs. Puddle near the left front corner.", "Dishwasher is leaking, quite a lot of water today. Towels everywhere."],
        question: "Is the leak during the wash, or when it drains?", answers: ["Mostly when it drains I think.", "During the wash, about ten minutes in."],
        findings: ["Door seal is cracked along the bottom edge.", "Drain hose has a split near the clamp."], parts: ["door seal", "drain hose"],
        repair: "replacing the worn seal and hose", fixed: "Leak stopped, floor stays dry through a full cycle.", symptom: "There's water on the floor when the dishwasher runs.",
      },
      {
        category: "Washing machine", subjects: ["Washer won't spin", "Washing machine stops mid cycle", "washer making loud noise"], about: /wash|spin|drum/i,
        reports: ["The washing machine stops before the spin and the clothes come out soaking.", "Our washer bangs loudly and then stops halfway through."],
        question: "Does it show an error code when it stops?", answers: ["Yes, E21 I believe.", "No code, the light just blinks."],
        findings: ["Drive belt is worn smooth.", "Drain pump is blocked and the motor is burnt."], parts: ["drive belt", "drain pump"],
        repair: "replacing the belt and pump", fixed: "Full spin, no noise.", symptom: "The washer stops before the spin.",
      },
      {
        category: "Refrigerator", subjects: ["Fridge not cold", "Fridge warm, freezer ok", "URGENT fridge stopped cooling"], about: /fridge|refrigerator|cool|cold|warm/i,
        reports: ["The fridge is warm since last night but the freezer still works. Food is going bad.", "Our display fridge isn't cooling, it reads 12 degrees."],
        question: "Can you hear the fan inside running?", answers: ["No, it's silent.", "It runs for a minute, then clicks off."],
        findings: ["Evaporator fan motor has seized.", "Start relay is failing, compressor is fine."], parts: ["fan motor", "start relay"],
        repair: "replacing the fan motor", fixed: "Back to 4 degrees and holding.", symptom: "The fridge is warm.",
      },
      {
        category: "Water heater", subjects: ["No hot water", "Water heater keeps going out", "hot water runs out fast"], about: /hot water|heater|pilot/i,
        reports: ["No hot water since this morning. The pilot won't stay lit.", "Hot water lasts about two minutes, then it's cold."],
        question: "Is it a gas or an electric unit?", answers: ["Gas, about 10 years old.", "Electric, under the stairs."],
        findings: ["Thermocouple is worn out.", "Lower heating element is burnt through."], parts: ["thermocouple", "heating element"],
        repair: "replacing the faulty element", fixed: "Hot water is back at 55 degrees.", symptom: "We have no hot water.",
      },
      {
        category: "Drains", subjects: ["Kitchen sink blocked", "Drain smells and backs up", "slow drain"], about: /sink|drain|block|clog/i,
        reports: ["The kitchen sink backs up whenever we use it. Plunger doesn't help.", "Drain in the prep area is slow and it smells terrible."],
        question: "Are any other drains slow too?", answers: ["The bathroom one is slow as well.", "No, only this one."],
        findings: ["Grease blockage about four metres in.", "Trap is cracked and partly collapsed."], parts: ["drain trap", "inlet valve"],
        repair: "clearing the line and replacing the trap", fixed: "Line cleared, water runs freely.", symptom: "The sink is backing up.",
      },
      {
        category: "Oven", subjects: ["Oven not heating", "Oven temperature way off", "oven door won't close"], about: /oven|heat|temperature/i,
        reports: ["The oven takes forever to heat and never reaches the set temperature.", "Oven is 40 degrees off, we can't bake like this."],
        question: "Is it the top, the bottom, or both that aren't heating?", answers: ["Only the bottom.", "Both, as far as I can tell."],
        findings: ["Bake element has a visible break.", "Temperature sensor reads wrong when hot."], parts: ["bake element", "temperature sensor"],
        repair: "replacing the element and calibrating", fixed: "Holds the set temperature within 3 degrees.", symptom: "The oven isn't reaching temperature.",
      },
    ],
  },
  b: {
    ...common,
    name: "Demo Company 2", trade: "Heating and cooling", firstTicket: 5001,
    users: [
      { id: 1, name: "Demo Staff 101", email: "staff101@company2.example.com", role: "admin" },
      { id: 2, name: "Demo Staff 102", email: "staff102@company2.example.com", role: "member" },
      { id: 3, name: "Demo Staff 103", email: "staff103@company2.example.com", role: "member" },
    ],
    technicians: [
      ["Demo Technician 101", "Cooling", "2016-05-02", true], ["Demo Technician 102", "Heating", "2020-02-10", true], ["Demo Technician 103", "Cooling", "2021-07-26", true],
      ["Demo Technician 104", "Heating", "2018-10-15", true], ["Demo Technician 105", "Cooling", "2023-03-13", true], ["Demo Technician 106", "Heating", "2022-09-05", true],
      ["Demo Technician 107", "Cooling", "2019-12-02", true], ["Demo Technician 108", "Heating", "2024-04-22", true], ["Demo Technician 109", "Cooling", "2015-01-19", false],
    ],
    customers: [
      ["Demo Customer 101", "business", "Weston"], ["Demo Customer 102", "home", "Weston"], ["Demo Customer 103", "business", "Fairview"], ["Demo Customer 104", "home", "Oakdale"],
      ["Demo Customer 105", "business", "Oakdale"], ["Demo Customer 106", "home", "Fairview"], ["Demo Customer 107", "business", "Weston"], ["Demo Customer 108", "home", "Weston"],
      ["Demo Customer 109", "business", "Fairview"], ["Demo Customer 110", "home", "Oakdale"], ["Demo Customer 111", "business", "Weston"], ["Demo Customer 112", "home", "Fairview"],
      ["Demo Customer 113", "business", "Weston"], ["Demo Customer 114", "home", null], ["Demo Customer 115", "business", "Oakdale"], ["Demo Customer 116", "home", "Weston"],
      ["Demo Customer 117", "business", "Fairview"], ["Demo Customer 118", "home", "Oakdale"], ["Demo Customer 119", "home", "Weston"], ["Demo Customer 120", "business", "Fairview"],
      ["demo customer 120", "business", "Fairview"], ["Demo Customer 121", "home", "Oakdale"], ["Demo Customer 122", "business", "Weston"], ["Demo Customer 123", "home", "Fairview"],
      ["Demo Customer 124", "business", null], ["Demo Customer 125", "home", "Weston"], ["Demo Customer 126", "home", "Oakdale"], ["Demo Customer 127", "business", "Fairview"],
      ["Demo Customer 128", "home", "Weston"], ["Demo Customer 129", "home", "Oakdale"],
    ],
    extras: ["The system was installed around 2014 if that helps.", "It's louder at night.", "Please call the mobile, not the office number.", "We have a service contract I think."],
    siteNotes: ["Filter was completely clogged, replaced it.", "Roof access needs the building manager's key.", "Refrigerant pressure is in range."],
    jobs: [
      {
        category: "Air conditioning", subjects: ["AC not cooling", "AC blowing warm air", "ac dead in server room"], about: /\bAC\b|air con|cool|warm/i,
        reports: ["The AC is running but only warm air comes out.", "AC in the server room isn't cooling, 29 degrees in there and rising."],
        question: "Is the outdoor unit running when the AC is on?", answers: ["It hums but the fan doesn't turn.", "Yes, it's running."],
        findings: ["Capacitor on the outdoor unit has failed.", "Condenser fan motor is seized."], parts: ["capacitor", "fan motor"],
        repair: "replacing the failed capacitor", fixed: "Cooling properly, 12 degree drop at the vents.", symptom: "The AC is blowing warm air.",
      },
      {
        category: "Furnace", subjects: ["Furnace won't start", "No heat", "heating keeps cutting out"], about: /furnace|heat/i,
        reports: ["The furnace clicks but never lights. It's getting cold in here.", "Heating cuts out every twenty minutes or so."],
        question: "Is there a blinking light on the control board, and how many blinks?", answers: ["Three blinks, then a pause.", "It just stays on."],
        findings: ["Igniter is cracked.", "Flame sensor is coated and the pressure switch is weak."], parts: ["igniter", "pressure switch"],
        repair: "replacing the igniter", fixed: "Lights first time, ran three full cycles.", symptom: "The furnace won't light.",
      },
      {
        category: "Heat pump", subjects: ["Heat pump icing up", "Heat pump noise", "heat pump not keeping up"], about: /heat pump|ice|icing|frost|noise/i,
        reports: ["There's thick ice on the outdoor heat pump and it barely heats.", "The heat pump makes a grinding noise and the house is cold."],
        question: "Does the ice ever melt off during the day?", answers: ["No, it just builds up.", "Partly, then it comes back at night."],
        findings: ["Defrost board isn't switching.", "Reversing valve sticks."], parts: ["defrost board", "reversing valve"],
        repair: "replacing the defrost board", fixed: "Defrosts on schedule, heating normally.", symptom: "The heat pump is icing over.",
      },
      {
        category: "Thermostat", subjects: ["Thermostat blank", "Thermostat reads wrong", "smart thermostat offline"], about: /thermostat|temperature|screen|reading/i,
        reports: ["The thermostat screen is blank, so nothing turns on.", "Thermostat says 24 but it's freezing in here."],
        question: "Have the batteries been changed recently?", answers: ["Yes, last week, no difference.", "It doesn't have any, it's wired."],
        findings: ["Common wire is broken at the furnace end.", "Thermostat's sensor has failed."], parts: ["thermostat", "control wire"],
        repair: "replacing the thermostat", fixed: "Reads correctly and controls both stages.", symptom: "The thermostat is blank.",
      },
      {
        category: "Ventilation", subjects: ["No airflow in back rooms", "Vent rattling", "extractor fan dead"], about: /air ?flow|vent|fan|rattl|damper|extractor/i,
        reports: ["Two rooms at the back get no airflow at all.", "The extractor fan is dead and the place is full of steam."],
        question: "Did it stop suddenly or fade over time?", answers: ["Suddenly, on Monday.", "It's been getting weaker for weeks."],
        findings: ["Damper actuator is stuck closed.", "Fan bearings are gone."], parts: ["damper actuator", "fan assembly"],
        repair: "replacing the actuator", fixed: "Airflow balanced in all rooms.", symptom: "There's no airflow.",
      },
    ],
  },
};
