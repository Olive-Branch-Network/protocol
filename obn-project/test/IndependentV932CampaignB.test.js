"use strict";
// Independent randomized model campaign, variant B: the owner is also the fund operator (as on
// mainnet, where one party holds both), and the charity fund and an extra wallet also stake as
// ordinary stakers. Seeds and length can be overridden:
//   CAMPAIGN_SEEDS=1,2,3 CAMPAIGN_OPS=300 npx hardhat test test/IndependentV932CampaignB.test.js --no-compile
const { defineCampaign } = require("./IndependentV932CampaignDriver.test.js");

defineCampaign("B", "owner is fund operator; fund also stakes", "93211,93212,93213,93214,93215", 800);
