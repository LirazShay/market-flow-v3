# API ציטוטי לאומי ב־Market Flow v3

זהו תיעוד של הממשק שבו משתמש הקוד. הסקריפט פועל מתוך טאב מסחר מחובר ב־`https://hb2.bankleumi.co.il`. לחיצה על **התחל מנתוני לאומי** מפעילה בקשות GET לכתובות יחסיות באותו origin, עם `credentials: "same-origin"` ו־`cache: "no-store"`. כל קוד האיסוף כלול ב־[market-flow-v3.js](./market-flow-v3.js).

## רצף הבקשות

| תפקיד | נתיב | בקשה ותשובה |
|---|---|---|
| גילוי קטלוג | `/lti/lti-app/api/MarketFast/MapHeat2` | בקשה ראשונה עם `page=1&pageCount=1` מחזירה את `data.MapHeat.recordCount`. בקשה שנייה עם `pageCount` בגודל הקטלוג קוראת את `data.MapHeat.records[]`. לכל נייר נדרשים `PaperId` ו־`PaperName`. |
| דגימת ציטוטים | `/lti/lti-app/api/SecuritiesFast/GetSecuritiesData` | `securityIds` מכיל מזהים מופרדים בפסיקים, לצד `responseType=1&is_gto=true&force=false`. התשובה היא מערך `data.SecuritiesData.Table.Security[]`. כל רשומה משויכת לנייר לפי `Key`. |

פרמטרי הסינון והמיון המלאים של הקטלוג נמצאים בפונקציה `buildMapUrl` ב־[source-core.js](./leumi/source-core.js). המתאם תומך בקטלוג של עד 561 ניירות ומחלק אותו לעד שלוש קבוצות מקבילות של עד 187 ניירות. אלה מגבלות של המימוש. המנוע מקבל סבב רק לאחר שהתקבלו כל הקבוצות והתאימו כל המזהים. מחזור הדגימה המבוקש הוא שנייה, וזמן ההמתנה המרבי לבקשת הקטלוג או לסבב הציטוטים הוא 12 שניות כברירת מחדל.

## שדות הציטוט

| שדה בתשובה | משמעות במערכת |
|---|---|
| `LastKnownRate` | שער העסקה האחרונה |
| `BuyLimit1`, `SellLimit1` | BID ו־ASK ברמה הראשונה |
| `BuyVolume1`, `SellVolume1` | הכמות המוצגת ביחידות בכל צד |
| `DailyDealsQuantity`, `DailyTurnover`, `DailyNISRevenue` | מונים יומיים של עסקאות, כמות ותמורה |
| `LastDealVolume` | כמות העסקה האחרונה |

בהדמיית מניות ת״א השערים באגורות מוכפלים ב־0.01 לקבלת שקלים. לדוגמה, שער מקור 1,000 נקלט כ־10 ₪. לכל קבוצה נשמר זמן קליטה מקומי. `Table.AsOfDate` שייך לקבוצה כולה. דגימה חדשה יכולה להכיל ציטוט זהה לקודמה.

## שגיאות ועצירה

HTTP 401 מוצג במתאם כ־`AUTH_REQUIRED`, HTTP 403 כ־`ACCESS_BLOCKED` ו־HTTP 429 כ־`RATE_LIMITED`. במקרים אלה האיסוף נעצר. תשובות חלקיות, מזהים זרים או כפולים ושגיאות רשת דוחים את הסבב. **עצור קליטה** מבטל בקשות פעילות וממתין לסיומן. פירוט המימוש נמצא ב־[source-adapter.js](./leumi/source-adapter.js).
