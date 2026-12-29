"use strict";
// Independent randomized model campaign, variant A: owner, fund operator, fund, treasury and
// executor are distinct addresses. Seeds and length can be overridden:
//   CAMPAIGN_SEEDS=1,2,3 CAMPAIGN_OPS=300 npx hardhat test test/IndependentV932CampaignA.test.js --no-compile
const { defineCampaign } = require("./IndependentV932CampaignDriver.test.js");

defineCampaign("A", "distinct roles", "93201,93202,93203,93204,93205,93206", 800);
