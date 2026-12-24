# DishSense — Medical, Non-HIPAA & Data Security Disclaimer

*Effective version: `2026-12-v1`*

By accessing, installing, self-hosting, or submitting information to **DishSense**, you acknowledge and agree to the following disclaimers. *(This document is informational and does not constitute formal legal advice.)*

## 1. Not Medical Professionals or Medical Advice (Not a Medical Device)
The authors, maintainers, and contributors of DishSense are **not medical professionals, physicians, bariatric specialists, or registered dietitians**. DishSense is a personal self-tracking software tool—**not** an FDA-cleared or regulated medical device. Nothing displayed, calculated, exported, or suggested by DishSense constitutes medical advice, diagnosis, or treatment. Always consult a qualified healthcare provider regarding diet, sodium/carbohydrate/protein targets, hydration, allergies, or post-surgical nutrition.

## 2. AI, Speech-to-Text & Third-Party Nutrition Database Limitations
DishSense relies on automated pipelines including local large language models (e.g., Ollama multimodal models), local speech-to-text models (e.g., Whisper), community-maintained barcode databases (Open Food Facts), and public reference tables (USDA FoodData Central). These outputs:
- **May hallucinate, misidentify foods, or misjudge portion sizes** from text, voice, or photos.
- **May omit allergens or misstate sodium, sugar, carbohydrate, or protein values** due to regional recipe variations or outdated product labels.
- Should be **independently verified** before being relied upon for any medical condition, medication dosing, allergy safety, or strict dietary restriction.

## 3. Not HIPAA-Compliant / No Business Associate Agreement (BAA)
Neither the DishSense source code nor any self-hosted or hosted instance is represented as **HIPAA-compliant** (Health Insurance Portability and Accountability Act) or compliant with equivalent healthcare-privacy regulations (such as HITECH, GDPR special-category clinical rules, or state medical-privacy statutes). No **Business Associate Agreement (BAA)** is offered or implied. Do **not** deploy or use DishSense as regulated clinical infrastructure or an official Electronic Health Record (EHR). Any doctor or guest Share Link is a **voluntary, user-initiated export** of self-reported estimates.

## 4. No Guarantee of Data Security, Confidentiality, or Availability
While DishSense incorporates practical engineering safeguards (federated OAuth, strict per-owner client rules, in-app admin access boundaries, and `SHA3-256` capability-token digests), **DishSense is not end-to-end encrypted** (the Firebase project owner and local AI worker host retain backend infrastructure access for operations and debugging), and **no software or cloud deployment can guarantee complete security**. DishSense is provided strictly **"AS IS"**, with **no warranty or guarantee against**:
- Unauthorized access, cyberattacks, security vulnerabilities, or data breaches;
- Data loss, corruption, deletion mistakes, or cloud/local worker outages;
- Misconfiguration of Firebase rules, service accounts, or client environments by instance operators.

You input health, food, photo, and voice data **strictly at your own risk** and are solely responsible for maintaining your own backups and exports (such as CSV downloads).

## 5. Share-Link Capability URLs & User Responsibility
Read-only Share Links operate as bearer capability URLs: **anyone who obtains an active, unrevoked Share Link URL can view the scoped nutrition report until it is revoked or expires**. Users are responsible for sharing links only with trusted recipients, scoping date ranges and photo visibility appropriately, setting expirations, and promptly revoking links they no longer wish to remain active.

## Licensing
DishSense source code is licensed under the **Apache License, Version 2.0** (see [`LICENSE`](./LICENSE) and [`NOTICE`](./NOTICE)), which includes additional copyright, patent retaliation, trademark exclusion, warranty disclaimer, and limitation-of-liability protections.
