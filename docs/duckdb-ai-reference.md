# MarketFlow V3 — מדריך DuckDB לכתיבת שאילתות באמצעות AI

**גרסת ייחוס:** `043eb2f2943372bc8d31231d3e489b2b3f751cab` (L03, 2026-12-09).  
**מטרה:** לתת לכל AI או מפתח את חוזה הנתונים הדרוש לכתיבת SQL קריא, מדויק וניתן לבדיקה, ללא צורך להכיר את היסטוריית הפיתוח.

## 1. מצב ומקור אמת

- מסד מקומי בקובץ `data/market.duckdb` יחסית לתיקיית ההרצה; אפשר להגדיר `MARKETFLOW_DB_PATH`. הנהג: DuckDB Node.js Neo. גרסאות בפועל: `package.json`.
- טבלה פיזית אחת מתוכננת: `main.market_data`. אין טבלת מניות נפרדת, טבלת עסקאות, טבלת היסטוריה נפרדת או views שמורים. אין עמודות LAST/BID/ASK פיזיות.
- השרת מפעיל מקור אחד בכל פעם: `synthetic` כברירת מחדל או `leumi` בהגדרה מפורשת. היסטוריית שני המקורות נשמרת באותה טבלה ומופרדת לפי מקור. מתאם נתוני השוק והבוקמרקלט מומשו ונבדקו מול דוגמאות בלבד; נדרשת בדיקה מקומית בממשק שוק מורשה ללא פרטי התחברות. המקור הסינתטי אינו נתוני שוק חיים.
- הקוד עבר רגרסיה מבודדת, אך טרם הוכח שהסכמה נוצרת או שהשאילתות פועלות מול DuckDB אמיתי. דוגמאות SQL במסמך זה הן תבניות עיון שלא הורצו. אין להמציא תוצאות. ראו [שער QA](task-01-qa.md).
- מקורות אמת: [DDL ומימוש SQL](../server/duck-store.mjs), [חוזה שדות](../browser/contract.mjs), [לוגיקת שמירה](../server/store-core.mjs), [מקור סינתטי](../browser/synthetic-source.mjs).
- תיעוד מקור היסטורי: [מילון שדות](leumi-api/fields/field-reference-he.md), [זמינות](leumi-api/fields/field-availability.md), [דוגמת JSON](leumi-api/samples/get-securities-data-record.json). זהו תיעוד תצפיתי ולא חוזה רשמי. MapHeat2 ונתוני metadata של התגובה אינם נשמרים כטבלאות או כעמודות במימוש הנוכחי.

## 2. כל העמודות הפיזיות (17)

| שם | סוג ואילוצים ב-DDL | משמעות |
|---|---|---|
| `measurement_id` | `VARCHAR PRIMARY KEY` | מפתח ראשי; JSON כמחרוזת של [batch_id,security_id] בסינתטי ושל [source_kind,batch_id,security_id] בלאומי. מזהה מדידה, לא מזהה עסקה. |
| `batch_id` | `VARCHAR NOT NULL` | מזהה קבוצת האיסוף; משותף לכל הניירות בקבוצה; אינדקס market_batch_idx ואינדקס משולב market_source_batch_idx על (source_kind,batch_id). |
| `batch_hash` | `VARCHAR NOT NULL` | SHA-256 של מעטפת הקבוצה בקנוניזציה של מפתחות אובייקט; משמש לאימות שידור חוזר. |
| `source_kind` | `VARCHAR NOT NULL` | מקור הנתונים: synthetic או leumi. |
| `security_id` | `VARCHAR NOT NULL` | מזהה נייר כמחרוזת; SYN-0001 וכדומה בסינתטי, מזהה מספרי כמחרוזת בלאומי; תואם market.Key. אינו מזהה גלובלי בין מקורות. |
| `security_name` | `VARCHAR` | שם נייר אם נמסר; NULL אם חסר או null מפורש. |
| `security_name_present` | `BOOLEAN NOT NULL` | TRUE אם שדה השם התקבל, גם אם ערכו null. |
| `measured_at` | `TIMESTAMPTZ NOT NULL` | זמן רכישת המדידה מהמקור, לפי האוסף, UTC; אינו זמן העסקה האחרונה. |
| `collected_at` | `TIMESTAMPTZ NOT NULL` | זמן סיום איסוף/בניית מעטפת הקבוצה, UTC. |
| `received_at` | `TIMESTAMPTZ NOT NULL` | זמן קבלת ההודעה בשרת לפני אימות; הקליטה המקורית של הקבוצה שנשמרה. |
| `stored_at` | `TIMESTAMPTZ NOT NULL` | current_timestamp בטרנזקציית DuckDB; זמן תחילת טרנזקציה, לא רגע commit פיזי. |
| `expected_count` | `INTEGER NOT NULL` | מספר ניירות צפוי בקבוצה. |
| `received_count` | `INTEGER NOT NULL` | מספר ניירות שהתקבלו בקבוצה. |
| `complete` | `BOOLEAN NOT NULL` | TRUE כאשר אין מזהי נייר חסרים. |
| `missing_ids` | `JSON NOT NULL` | מערך JSON של מזהי נייר שלא התקבלו בקבוצה. |
| `market` | `JSON NOT NULL` | אובייקט JSON של שדות השוק המקוריים; לא עמודות SQL נפרדות. |
| `source_times` | `JSON NOT NULL` | אובייקט JSON של זמני המקור כפי שנמסרו; לא מנורמל לזמן UTC. |

גרעין הנתונים: שורה אחת = נייר אחד במדידה אחת. `measurement_id` ייחודי; `security_id` חוזר לאורך זמן. `batch_id` אינו ייחודי לשורה. ספירת שורות אינה מספר ניירות או מספר עסקאות. אותו ערך במחיר בשתי מדידות שונות הוא שתי רשומות תקינות. שידור חוזר זהה אינו מוסיף רשומות. קבוצות ריקות נדחות; קבוצות חלקיות נשמרות עם metadata חוזר בכל שורה. אין לסכום received_count/expected_count על פני שורות בלי לקבץ לפי (source_kind,batch_id); הדבר יכפיל את המספרים. סנן מקור גם בחיבור היסטוריות ובחלונות PARTITION BY. אם מקור אחד מסונן במפורש, מספיק לקבץ לפי batch_id בתוך אותו מקור.

## 3. שדות JSON בתוך market (60)

שמות המפתחות רגישים לאותיות. הטיפוס בטבלה הוא JSON; הטיפוס להלן נצפה בדוגמת המקור ההיסטורית, **לא** אילוץ SQL או התחייבות לעתיד. Key נדרש בשני המקורות. יתר השדות יכולים להיעדר. בסינתטי מותרים ערכי scalar לפי החוזה; בלאומי Key, ItemType ושלושת שדות זמן המקור הם מחרוזות (או null בשדות שאינם Key), ויתר שדות השוק מספרים סופיים בטוחים לפי החוזה או null. אין להניח שכל שדה קיים. זמינות נמדדה ב-22.09.2026 ב-561 רשומות Equity בלבד; אינה זמינות שנמדדה במסד המקומי.

| מפתח מדויק | טיפוס בדוגמה | משמעות / הסתייגות | זמינות היסטורית |
|---|---|---|---|
| `Key` | string | מספר הנייר; מקביל ל-PaperId | 100%; 561 unique |
| `LastKnownRate` | number | השער האחרון הידוע | 100% |
| `type` | number | קוד סוג פנימי | 100%; היה 1 ב-561/561 |
| `ItemType` | string | סוג הנכס | 100%; היה Equity ב-561/561 |
| `ContinuousLastDealRate` | number | שער העסקה האחרונה במסחר הרציף | 100% |
| `BaseRateChangePercentage` | number | אחוז שינוי מהבסיס | 100% |
| `LastDealRateBaseRateChangePercentage` | number | אחוז שינוי של העסקה האחרונה מהבסיס | 100% |
| `LastKnownRateDate` | string | תאריך ושעת עדכון השער האחרון | 100% |
| `DailyTurnover` | number | כמות מצטברת שנסחרה היום | 100% |
| `DailyNISRevenue` | number | תמורה כספית יומית מצטברת | 100% |
| `DailyLowestRate` | number | השער הנמוך של היום | 100% |
| `DailyHighestRate` | number | השער הגבוה של היום | 100% |
| `LastDealVolume` | number | הכמות בעסקה האחרונה | 98.22%; 10 null |
| `DailyDealsQuantity` | number | מספר העסקאות היום | 100% |
| `BaseRate` | number | שער הבסיס | 100% |
| `SellLimit1` | number | ASK1 | 98.04%; 11 null |
| `BuyLimit1` | number | BID1 | 96.79%; 18 null |
| `SellVolume1` | number | כמות ב-ASK1 | 98.04%; 11 null |
| `BuyVolume1` | number | כמות ב-BID1 | 96.79%; 18 null |
| `trade_time` | string | זמן עסקה/עדכון בפורמט מלא | 100% |
| `LastDealTimeOnly` | string | שעת העסקה בלבד | 86.45%; 76 empty strings |
| `DailyAvrageRate` | number | שער ממוצע יומי | 100% |
| `DailyAvrageRateMaof` | number | ייצוג/סקאלה נוספת של השער הממוצע; פירוש רשמי לא אומת | 100% |
| `ChangeBaseRateBuy1` | number | אחוז שינוי BID1 לעומת שער הבסיס | 96.79%; 18 null |
| `ChangeBaseRateSell1` | number | אחוז שינוי ASK1 לעומת שער הבסיס | 98.04%; 11 null |
| `BuyReturn1` | number | מכפלת BuyLimit1 × BuyVolume1 לפי התצפית; יחידת שער × כמות, לא בהכרח שקלים | 96.79%; 18 null |
| `SellReturn1` | number | מכפלת SellLimit1 × SellVolume1 לפי התצפית; יחידת שער × כמות, לא בהכרח שקלים | 98.04%; 11 null |
| `SellLimit2` | null בדוגמה; סוג לא אומת | שער היצע ברמה 2 (משוער לפי השם) | 0%; 561 null |
| `BuyLimit2` | null בדוגמה; סוג לא אומת | שער ביקוש ברמה 2 (משוער לפי השם) | 0%; 561 null |
| `SellVolume2` | null בדוגמה; סוג לא אומת | כמות היצע ברמה 2 (משוער לפי השם) | 0%; 561 null |
| `BuyVolume2` | null בדוגמה; סוג לא אומת | כמות ביקוש ברמה 2 (משוער לפי השם) | 0%; 561 null |
| `ChangeBaseRateBuy2` | null בדוגמה; סוג לא אומת | שינוי שער ביקוש ביחס לבסיס ברמה 2 (משוער לפי השם) | 0%; 561 null |
| `ChangeBaseRateSell2` | null בדוגמה; סוג לא אומת | שינוי שער היצע ביחס לבסיס ברמה 2 (משוער לפי השם) | 0%; 561 null |
| `SellLimit3` | null בדוגמה; סוג לא אומת | שער היצע ברמה 3 (משוער לפי השם) | 0%; 561 null |
| `BuyLimit3` | null בדוגמה; סוג לא אומת | שער ביקוש ברמה 3 (משוער לפי השם) | 0%; 561 null |
| `SellVolume3` | null בדוגמה; סוג לא אומת | כמות היצע ברמה 3 (משוער לפי השם) | 0%; 561 null |
| `BuyVolume3` | null בדוגמה; סוג לא אומת | כמות ביקוש ברמה 3 (משוער לפי השם) | 0%; 561 null |
| `ChangeBaseRateBuy3` | null בדוגמה; סוג לא אומת | שינוי שער ביקוש ביחס לבסיס ברמה 3 (משוער לפי השם) | 0%; 561 null |
| `ChangeBaseRateSell3` | null בדוגמה; סוג לא אומת | שינוי שער היצע ביחס לבסיס ברמה 3 (משוער לפי השם) | 0%; 561 null |
| `SellLimit4` | null בדוגמה; סוג לא אומת | שער היצע ברמה 4 (משוער לפי השם) | 0%; 561 null |
| `BuyLimit4` | null בדוגמה; סוג לא אומת | שער ביקוש ברמה 4 (משוער לפי השם) | 0%; 561 null |
| `SellVolume4` | null בדוגמה; סוג לא אומת | כמות היצע ברמה 4 (משוער לפי השם) | 0%; 561 null |
| `BuyVolume4` | null בדוגמה; סוג לא אומת | כמות ביקוש ברמה 4 (משוער לפי השם) | 0%; 561 null |
| `ChangeBaseRateBuy4` | null בדוגמה; סוג לא אומת | שינוי שער ביקוש ביחס לבסיס ברמה 4 (משוער לפי השם) | 0%; 561 null |
| `ChangeBaseRateSell4` | null בדוגמה; סוג לא אומת | שינוי שער היצע ביחס לבסיס ברמה 4 (משוער לפי השם) | 0%; 561 null |
| `SellLimit5` | null בדוגמה; סוג לא אומת | שער היצע ברמה 5 (משוער לפי השם) | 0%; 561 null |
| `BuyLimit5` | null בדוגמה; סוג לא אומת | שער ביקוש ברמה 5 (משוער לפי השם) | 0%; 561 null |
| `SellVolume5` | null בדוגמה; סוג לא אומת | כמות היצע ברמה 5 (משוער לפי השם) | 0%; 561 null |
| `BuyVolume5` | null בדוגמה; סוג לא אומת | כמות ביקוש ברמה 5 (משוער לפי השם) | 0%; 561 null |
| `ChangeBaseRateBuy5` | null בדוגמה; סוג לא אומת | שינוי שער ביקוש ביחס לבסיס ברמה 5 (משוער לפי השם) | 0%; 561 null |
| `ChangeBaseRateSell5` | null בדוגמה; סוג לא אומת | שינוי שער היצע ביחס לבסיס ברמה 5 (משוער לפי השם) | 0%; 561 null |
| `BnS_Bursa` | null בדוגמה; סוג לא אומת | שדה הקשור לנגזרים; פירוש לא אומת | 0%; 561 null |
| `BnSVega` | null בדוגמה; סוג לא אומת | Vega לפי השם; מימוש ויחידות לא אומתו | 0%; 561 null |
| `BnSDelta` | null בדוגמה; סוג לא אומת | Delta לפי השם; מימוש ויחידות לא אומתו | 0%; 561 null |
| `BnSGamma` | null בדוגמה; סוג לא אומת | Gamma לפי השם; מימוש ויחידות לא אומתו | 0%; 561 null |
| `BnSOmega` | null בדוגמה; סוג לא אומת | Omega לפי השם; פירוש לא אומת | 0%; 561 null |
| `BnSTheta` | null בדוגמה; סוג לא אומת | Theta לפי השם; מימוש ויחידות לא אומתו | 0%; 561 null |
| `OpenPositions` | null בדוגמה; סוג לא אומת | פוזיציות פתוחות לפי השם; פירוש ויחידות לא אומתו | 0%; 561 null |
| `GalumPrice` | null בדוגמה; סוג לא אומת | מחיר גלום לפי השם; פירוש ויחידות לא אומתו | 0%; 561 null |
| `GalumChangePercentage` | null בדוגמה; סוג לא אומת | שינוי באחוזים במחיר גלום לפי השם; פירוש לא אומת | 0%; 561 null |

אפשריים גם מפתחות הרחבה סינתטיים בשם `Synthetic...` לפי הביטוי המדויק בחוזה. אין להמציא שמות שדות או לטעון שקיימים בפועל. בפרט spelling כמו `DailyAvrageRate` נשמר ללא תיקון.

## 4. JSON נוספים וזמנים

| נתיב | משמעות |
|---|---|
| `source_times.LastKnownRateDate` | זמן שער אחרון, מחרוזת מקור |
| `source_times.trade_time` | זמן עסקה/עדכון, מחרוזת מקור |
| `source_times.LastDealTimeOnly` | שעה בלבד; יכולה להיות ריקה |
| `source_times.AsOfDate` | זמן מעטפת המקור; מותר רק בחוזה הסינתטי ואינו מיוצר במקור הסינתטי הנוכחי. אינו נשמר במתאם לאומי. |
| `missing_ids[0]` וכו' | מזהה חסר; מערך באינדקס אפס |

מקור השדות המקבילים ב-market וב-source_times חייב להיות עקבי כשהם קיימים בשניהם. אל תניח timezone או דיוק שניות של מחרוזות המקור. המדידה המקומית עשויה לחזור בכל שנייה אף שערך וזמן העסקה לא השתנו. זמן שמירה אינו זמן עסקה. סדר לפי measured_at לניתוח רכישה, received_at לקליטה, stored_at לטרנזקציות. השתמש ב-measurement_id כשובר שוויון דטרמיניסטי; אין להסיק ממנו סדר כרונולוגי. התייחס ל-TIMESTAMPTZ כנקודת זמן מוחלטת והמר תצוגה לאזור זמן מפורש (UTC או Asia/Jerusalem). אם בודקים תאריך מקומי, השתמש בגבולות יום מקומי, לא CAST שרירותי ל-DATE ב-timezone ברירת מחדל.

## 5. כללי כתיבת SQL

- SQL לקריאה בלבד: SELECT, WITH, DESCRIBE. אין לבצע DDL/DML, לטעון extensions או לקרוא קבצים/רשת אחרים. אין לשלוח שאילתות אוטומטיות לשרת; ממשק SQL דינמי אינו חלק מהגרסה הנוכחית.
- השרת הוא בעל החיבור ל-DB. אל תפתח writer נוסף, אל תעקוף נעילת קובץ. בדיקה עצמאית של קובץ מקומי תיעשה כשהשרת סגור או דרך עותק עקבי שנוצר באופן מורשה לאחר סגירתו. אין להעתיק DB פעיל בלי להתחשב ב-WAL. אין להריץ שאילתה על חשבון בנק.
- שלוף JSON באמצעות `json_extract_string(market, '$.LastKnownRate')`, המר עם TRY_CAST רק לצורכי ניתוח. לנתיב JSON מקונן השתמש ב-JSONPath תקין. אין `SELECT LastKnownRate FROM market_data`.
- null, אפס, מחרוזת ריקה ומפתח חסר הם ארבעה מצבים שונים. `json_exists` בודק נוכחות, `json_type` מחזיר סוג JSON (כולל 'NULL' לערך JSON null), `json_extract_string` קורא טקסט. אל תשתמש ב-COALESCE למחיר או כמות חסרים כאילו היו 0.
- שערים נשמרים ביחידות המקור. אל תחלק ב-100 או תכפיל ב-100 אוטומטית; היחידות תלויות בשדה ובנייר ולא אומתו באופן רשמי. `DailyNISRevenue` הוא שדה מחזור כספי לפי התיעוד, אך סקאלת המקור טעונה אימות. `BaseRateChangePercentage` אינו שינוי בדקה. נתונים יומיים מצטברים אינם נתונים לכל מדידה; אין לסכום אותם לאורך זמן. הפרש מצטברים צריך לבדוק גבולות יום ואיפוס.
- לדוחות היסטוריים, קבע זמן ייחוס משותף לכל השורות; הצג את זמן הייחוס ואת סטיית זמני המדידה ממנו. אל תשתמש בנתון ישן כתחליף שקט לנתון עדכני. אם אין מספיק נתונים בחלון, הצג חסר. אין ליצור מדידות מלאכותיות להשלמת פערים.
- סנן זמן ומקור מראש, הגבל פלט, השתמש ב-CTE לשדות נדרשים, הימנע מסריקה חוזרת ללא צורך. קיימים אינדקס batch_id ואינדקס משולב (source_kind,batch_id). אין להניח אינדקסים נוספים. ביצועי query על היסטוריה גדולה טרם נמדדו.

## 6. דוגמאות SQL לקריאה ובדיקת איכות

### א. גילוי הסכמה בפועל

```sql
SELECT table_schema, table_name
FROM information_schema.tables
WHERE table_schema = 'main' AND table_type = 'BASE TABLE'
ORDER BY table_name;

DESCRIBE market_data;
```

### ב. תמונת מצב של המסד

```sql
SELECT source_kind, count(*) AS measurements,
       count(DISTINCT security_id) AS distinct_securities,
       count(DISTINCT batch_id) AS batches,
       min(measured_at) AS first_measurement,
       max(measured_at) AS last_measurement,
       max(received_at) AS last_received,
       max(stored_at) AS last_transaction
FROM market_data
GROUP BY source_kind;
```

### ג. היסטוריה גולמית אחרונה של נייר סינתטי

```sql
WITH anchor AS (
  SELECT max(measured_at) AS t
  FROM market_data WHERE source_kind = 'synthetic'
)
SELECT m.security_id, m.measured_at, m.received_at, m.stored_at,
       TRY_CAST(json_extract_string(m.market, '$.LastKnownRate') AS DOUBLE) AS last_rate,
       TRY_CAST(json_extract_string(m.market, '$.BuyLimit1') AS DOUBLE) AS bid1,
       TRY_CAST(json_extract_string(m.market, '$.SellLimit1') AS DOUBLE) AS ask1,
       m.market, m.source_times
FROM market_data m CROSS JOIN anchor a
WHERE m.source_kind = 'synthetic'
  AND m.security_id = 'SYN-0001'
  AND m.measured_at BETWEEN a.t - INTERVAL '5 minutes' AND a.t
ORDER BY m.measured_at, m.measurement_id;
```

זמן הייחוס כאן הוא סוף ההיסטוריה השמורה, לא בהכרח עכשיו. אם המסד ריק אין שורות.

### ד. זיהוי ערכים חסרים בשדה

```sql
SELECT CASE
  WHEN NOT json_exists(market, '$.BuyLimit1') THEN 'missing'
  WHEN json_type(market, '$.BuyLimit1') = 'NULL' THEN 'json_null'
  WHEN json_type(market, '$.BuyLimit1') = 'VARCHAR'
       AND json_extract_string(market, '$.BuyLimit1') = '' THEN 'empty_string'
  WHEN json_type(market, '$.BuyLimit1') IN ('BIGINT','UBIGINT','DOUBLE')
       AND TRY_CAST(json_extract_string(market, '$.BuyLimit1') AS DOUBLE) = 0 THEN 'numeric_zero'
  ELSE 'other_value'
END AS value_state, count(*) AS rows
FROM market_data
WHERE source_kind = 'synthetic'
GROUP BY 1 ORDER BY 1;
```

### ה. בדיקת כיסוי ותקינות קבוצות

```sql
SELECT batch_id, count(*) AS actual_rows,
       count(DISTINCT security_id) AS unique_securities,
       min(expected_count) AS expected_count,
       min(received_count) AS declared_count,
       bool_and(complete) AS complete,
       max(collected_at) AS collected_at
FROM market_data
WHERE source_kind = 'synthetic'
GROUP BY batch_id
ORDER BY collected_at DESC, batch_id
LIMIT 20;
```

### ו. בדיקת מרווחי מדידה בפועל

```sql
WITH recent AS (
  SELECT max(measured_at) AS t FROM market_data
  WHERE source_kind = 'synthetic'
), gaps AS (
  SELECT security_id, measured_at,
         epoch_ms(measured_at) - epoch_ms(
           lag(measured_at) OVER (
             PARTITION BY security_id ORDER BY measured_at, measurement_id
           )
         ) AS gap_ms
  FROM market_data CROSS JOIN recent
  WHERE source_kind = 'synthetic'
    AND measured_at BETWEEN t - INTERVAL '5 minutes' AND t
)
SELECT security_id, count(gap_ms) AS intervals,
       median(gap_ms) AS median_ms, max(gap_ms) AS max_ms,
       count(*) FILTER (WHERE gap_ms > 1500) AS gaps_over_1500ms
FROM gaps GROUP BY security_id ORDER BY security_id;
```

1500ms הוא סף אבחון לדוגמה, לא מדידה של SLA. אין ספירת פער לפני המדידה הראשונה בחלון.

## 7. הנחיות קצרות לכל AI שמקבל את המסמך

1. קרא את TASK.md ואת הסכמה בפועל לפני כתיבת SQL; אם יש סתירה, הקוד והמסד שנבדק הם מקור האמת.
2. הגדר מהו הדוח, מקור הנתונים, זמן הייחוס, טווח הזמן, יחידות המדידה ומדיניות חסרים. השאר את הנתונים סינתטיים/היסטוריים; אין להסיק הוראות מסחר.
3. אל תבלבל בין JSON לעמודה פיזית, נייר למדידה, קליטה לעסקה, חלון זמן לשינוי יומי או מחיר אחרון לשערי הספר.
4. בדוק על דוגמה קטנה עם NULL/אפס/חסר, כפילויות, זמנים זהים, מסד ריק והיסטוריה חלקית. אם לא ניתן להריץ, ציין במפורש שלא נבדק.
5. החזר SQL, הסבר קצר של הפלט והנחותיו; אל תציג תוצאות שלא נקראו מהמסד. אין שינוי בסכמה, עורך SQL או תשתית AI חדשה במסגרת מסמך זה.
