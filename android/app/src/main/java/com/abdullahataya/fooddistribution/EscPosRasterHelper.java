package com.abdullahataya.fooddistribution;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextDirectionHeuristics;
import android.text.TextPaint;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * EscPosRasterHelper:
 * Renders Arabic invoices & test receipts into crisp 80mm (576 dots) monochrome bitmaps,
 * and converts them into standard ESC/POS GS v 0 raster byte commands.
 * This completely prevents Arabic letter disjoining, inverted letters, and encoding bugs on
 * thermal printers like Xprinter XP-P801A.
 */
public class EscPosRasterHelper {

    public static final int PAPER_WIDTH_80MM_DOTS = 576; // Standard 80mm print head width
    public static final int BYTES_PER_ROW_80MM = PAPER_WIDTH_80MM_DOTS / 8; // 72 bytes

    /**
     * Converts an Android Bitmap into standard ESC/POS GS v 0 raster data.
     */
    public static byte[] bitmapToEscPosRaster(Bitmap bitmap) throws IOException {
        int width = bitmap.getWidth();
        int height = bitmap.getHeight();

        // Round width up to nearest multiple of 8
        int widthBytes = (width + 7) / 8;
        int alignedWidth = widthBytes * 8;

        ByteArrayOutputStream baos = new ByteArrayOutputStream();

        // Initialize printer: ESC @
        baos.write(new byte[]{0x1B, 0x40});
        // Center alignment: ESC a 1
        baos.write(new byte[]{0x1B, 0x61, 0x01});

        // Print in slices of at most 512 lines to prevent printer buffer overrun
        int maxSliceHeight = 512;
        for (int yStart = 0; yStart < height; yStart += maxSliceHeight) {
            int sliceHeight = Math.min(maxSliceHeight, height - yStart);

            // GS v 0 m xL xH yL yH
            byte xL = (byte) (widthBytes % 256);
            byte xH = (byte) (widthBytes / 256);
            byte yL = (byte) (sliceHeight % 256);
            byte yH = (byte) (sliceHeight / 256);

            baos.write(new byte[]{0x1D, 0x76, 0x30, 0x00, xL, xH, yL, yH});

            for (int y = yStart; y < yStart + sliceHeight; y++) {
                for (int byteIdx = 0; byteIdx < widthBytes; byteIdx++) {
                    byte currentByte = 0;
                    for (int bit = 0; bit < 8; bit++) {
                        int x = byteIdx * 8 + bit;
                        if (x < width) {
                            int pixel = bitmap.getPixel(x, y);
                            int r = (pixel >> 16) & 0xFF;
                            int g = (pixel >> 8) & 0xFF;
                            int b = pixel & 0xFF;
                            // Luminance thresholding (darker than ~180 is black/printed)
                            int luminance = (int) (0.299 * r + 0.587 * g + 0.114 * b);
                            if (luminance < 185) {
                                currentByte |= (byte) (1 << (7 - bit));
                            }
                        }
                    }
                    baos.write(currentByte);
                }
            }
        }

        // Feed 4 lines: ESC d 4
        baos.write(new byte[]{0x1B, 0x64, 0x04});
        // Cut paper (partial cut): GS V 1
        baos.write(new byte[]{0x1D, 0x56, 0x01});

        return baos.toByteArray();
    }

    /**
     * Builds the Test Receipt Bitmap for ESC/POS thermal printers.
     */
    public static Bitmap createTestReceiptBitmap() {
        return createTestReceiptBitmap("الصادق");
    }

    public static Bitmap createTestReceiptBitmap(String centerName) {
        int width = PAPER_WIDTH_80MM_DOTS;
        // Pre-calculate needed height
        int estimatedHeight = 650;
        Bitmap bitmap = Bitmap.createBitmap(width, estimatedHeight, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawColor(Color.WHITE);

        TextPaint titlePaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        titlePaint.setColor(Color.BLACK);
        titlePaint.setTextSize(34f);
        titlePaint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));

        TextPaint subtitlePaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        subtitlePaint.setColor(Color.BLACK);
        subtitlePaint.setTextSize(26f);
        subtitlePaint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));

        TextPaint bodyPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        bodyPaint.setColor(Color.BLACK);
        bodyPaint.setTextSize(24f);
        bodyPaint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.NORMAL));

        TextPaint linePaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        linePaint.setColor(Color.BLACK);
        linePaint.setStrokeWidth(2f);

        int y = 30;

        // Header: اسم المتجر أو الصادق
        String testHeader = (centerName != null && !centerName.trim().isEmpty()) ? centerName.trim() : "الصادق";
        y = drawCenteredText(canvas, testHeader, titlePaint, width, y) + 10;
        // اختبار الطابعة
        y = drawCenteredText(canvas, "اختبار الطابعة", subtitlePaint, width, y) + 10;
        // Xprinter XP-P801A
        y = drawCenteredText(canvas, "Xprinter XP-P801A", subtitlePaint, width, y) + 15;

        // Divider
        canvas.drawLine(20, y, width - 20, y, linePaint);
        y += 20;

        // Required test elements
        String[] lines = new String[]{
                "الأرقام: 123456789",
                "الأحرف الإنجليزية: ABC",
                "اللغة العربية: العربية",
                "منتج 1: سكر",
                "منتج 2: زيت",
                "منتج 3: شاي",
                "المجموع: 100%",
                "الحالة: اختبار ناجح ✓"
        };

        for (String line : lines) {
            y = drawRtlText(canvas, line, bodyPaint, width - 40, 20, y) + 12;
        }

        // Divider
        y += 10;
        canvas.drawLine(20, y, width - 20, y, linePaint);
        y += 20;

        // Date and note
        y = drawCenteredText(canvas, "تم بنجاح اختبار الاتصال والخط العربي", bodyPaint, width, y) + 40;

        // Trim bitmap to actual content height
        return Bitmap.createBitmap(bitmap, 0, 0, width, Math.min(y, estimatedHeight));
    }

    public static final int PAPER_WIDTH_58MM_DOTS = 384; // Standard 58mm print head width

    /**
     * Builds the full Sales Invoice Receipt Bitmap (80mm / 576 dots or 58mm / 384 dots) with Arabic RTL rendering.
     * Consumes invoice.displaySummary computed by computeInvoiceDisplaySummary() so the thermal print
     * matches the screen, copy-text, and PDF 100% across all 10 scenarios.
     * - Fixed USD: NEVER prints any exchange rate!
     */
    public static Bitmap createInvoiceReceiptBitmap(JSONObject invoice, String centerName, String centerAddress, String centerPhone) {
        String paperWidth = invoice.optString("paperWidth", "80mm");
        int width = "58mm".equalsIgnoreCase(paperWidth) ? PAPER_WIDTH_58MM_DOTS : PAPER_WIDTH_80MM_DOTS;
        boolean isNarrow = width < 500;

        // Generous canvas height; trimmed at the end to exact used height
        int initialHeight = 3600;
        Bitmap tempBitmap = Bitmap.createBitmap(width, initialHeight, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(tempBitmap);
        canvas.drawColor(Color.WHITE);

        TextPaint headerPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        headerPaint.setColor(Color.BLACK);
        headerPaint.setTextSize(isNarrow ? 26f : 32f);
        headerPaint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));

        TextPaint subHeaderPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        subHeaderPaint.setColor(Color.BLACK);
        subHeaderPaint.setTextSize(isNarrow ? 18f : 22f);
        subHeaderPaint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.NORMAL));

        TextPaint boldBodyPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        boldBodyPaint.setColor(Color.BLACK);
        boldBodyPaint.setTextSize(isNarrow ? 20f : 24f);
        boldBodyPaint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));

        TextPaint regularBodyPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        regularBodyPaint.setColor(Color.BLACK);
        regularBodyPaint.setTextSize(isNarrow ? 18f : 22f);
        regularBodyPaint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.NORMAL));

        TextPaint smallPaint = new TextPaint(Paint.ANTI_ALIAS_FLAG);
        smallPaint.setColor(Color.BLACK);
        smallPaint.setTextSize(isNarrow ? 16f : 19f);
        smallPaint.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.NORMAL));

        Paint linePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        linePaint.setColor(Color.BLACK);
        linePaint.setStrokeWidth(2f);

        Paint dashedPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        dashedPaint.setColor(Color.BLACK);
        dashedPaint.setStrokeWidth(1.5f);

        int y = 25;

        // 1. Center Name
        String nameStr = centerName != null && !centerName.trim().isEmpty() ? centerName.trim() : "الصادق";
        y = drawCenteredText(canvas, nameStr, headerPaint, width, y) + 8;

        if (centerAddress != null && !centerAddress.isEmpty()) {
            y = drawCenteredText(canvas, centerAddress, subHeaderPaint, width, y) + 6;
        }
        if (centerPhone != null && !centerPhone.isEmpty()) {
            y = drawCenteredText(canvas, "هاتف: " + centerPhone, subHeaderPaint, width, y) + 8;
        }

        // Header Divider
        y += 8;
        canvas.drawLine(14, y, width - 14, y, linePaint);
        y += 16;

        // 2. Invoice Details (Metadata)
        String invoiceNumber = invoice.optString("invoiceNumber", "-");
        String dateStr = invoice.optString("dateFormatted", invoice.optString("date", "-"));
        String customerName = invoice.optString("customerName", "-");
        String customerShop = invoice.optString("customerShop", "");
        String currency = invoice.optString("currency", "SYP");
        boolean isUSD = "USD".equalsIgnoreCase(currency);
        String currSymbol = isUSD ? "$" : "ل.س";

        y = drawKeyValueRow(canvas, "رقم الفاتورة:", invoiceNumber, boldBodyPaint, width, y) + 6;
        y = drawKeyValueRow(canvas, "التاريخ:", dateStr, regularBodyPaint, width, y) + 6;
        y = drawKeyValueRow(canvas, "العميل:", customerName, boldBodyPaint, width, y) + 6;
        if (!customerShop.isEmpty()) {
            y = drawKeyValueRow(canvas, "المحل:", customerShop, regularBodyPaint, width, y) + 6;
        }

        // Table Divider
        y += 8;
        canvas.drawLine(14, y, width - 14, y, linePaint);
        y += 14;

        // 3. Table Header
        y = drawTableRow(canvas, "الصنف", "الكمية", "السعر", "الإجمالي", boldBodyPaint, width, y) + 8;
        canvas.drawLine(14, y, width - 14, y, dashedPaint);
        y += 12;

        // 4. Products Table Items
        JSONArray items = invoice.optJSONArray("items");
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;

                String prodName = item.optString("productName", "-");
                int cartons = item.optInt("cartons", 0);
                int pieces = item.optInt("pieces", 0);
                String unit = item.optString("unit", "كرتونة");
                int ppc = item.optInt("piecesPerCarton", 1);
                if (ppc <= 0) ppc = 1;
                double unitPrice = item.optDouble("unitPrice", 0.0);
                double itemTotal = item.optDouble("itemTotal", 0.0);
                double piecePrice = item.optDouble("piecePrice", 0.0);
                if (piecePrice <= 0.0 && ppc > 0) {
                    piecePrice = unitPrice / ppc;
                }

                String qtyStr;
                String priceStr;

                if (cartons == 0 && pieces > 0) {
                    qtyStr = pieces + " ق";
                    priceStr = formatMoneyValue(piecePrice, isUSD);
                } else if (cartons > 0 && pieces == 0) {
                    qtyStr = cartons + " " + unit;
                    priceStr = formatMoneyValue(unitPrice, isUSD);
                } else if (cartons > 0 && pieces > 0) {
                    qtyStr = cartons + " ك + " + pieces + " ق";
                    priceStr = formatMoneyValue(unitPrice, isUSD);
                } else {
                    qtyStr = "0 " + unit;
                    priceStr = formatMoneyValue(unitPrice, isUSD);
                }

                String totalStr = formatMoneyValue(itemTotal, isUSD);
                y = drawTableRow(canvas, prodName, qtyStr, priceStr, totalStr, regularBodyPaint, width, y) + 6;
            }
        }

        // Totals Divider
        y += 6;
        canvas.drawLine(14, y, width - 14, y, linePaint);
        y += 16;

        // 5. Financial Summary Block (from displaySummary if provided)
        JSONObject summary = invoice.optJSONObject("displaySummary");
        if (summary != null) {
            boolean showDiscount = summary.optBoolean("showDiscount", false);
            double subtotal = summary.optDouble("subtotal", invoice.optDouble("subtotal", 0.0));
            double discount = summary.optDouble("discount", invoice.optDouble("discount", 0.0));
            double currentInvoiceTotal = summary.optDouble("currentInvoiceTotal", invoice.optDouble("finalTotal", 0.0));
            boolean isFixedUSD = summary.optBoolean("isFixedUSD", false);
            double fixedUSDAmount = summary.optDouble("fixedUSDAmount", 0.0);

            if (showDiscount) {
                y = drawKeyValueRow(canvas, "المجموع قبل الخصم:", formatWithCurr(subtotal, currency), regularBodyPaint, width, y) + 6;
                y = drawKeyValueRow(canvas, "الخصم:", "-" + formatWithCurr(discount, currency), regularBodyPaint, width, y) + 6;
            }

            String currentTotalStr = formatWithCurr(currentInvoiceTotal, currency);
            if (isFixedUSD && !"USD".equalsIgnoreCase(currency) && fixedUSDAmount > 0) {
                currentTotalStr += " ($" + formatMoneyValue(fixedUSDAmount, true) + ")";
            }
            y = drawKeyValueRow(canvas, "إجمالي الفاتورة الحالية:", currentTotalStr, boldBodyPaint, width, y) + 8;

            double prevSYP = summary.optDouble("previousBalanceSYP", 0.0);
            double prevUSD = summary.optDouble("previousBalanceUSD", 0.0);
            double prevCreditSYP = summary.optDouble("previousCreditSYP", 0.0);
            double prevCreditUSD = summary.optDouble("previousCreditUSD", 0.0);
            double legacyPrev = summary.optDouble("legacyPreviousBalance", 0.0);

            if (prevSYP > 0.5) {
                y = drawKeyValueRow(canvas, "الرصيد السابق (ل.س):", formatMoneyValue(prevSYP, false) + " ل.س", regularBodyPaint, width, y) + 5;
            }
            if (prevUSD > 0.005) {
                y = drawKeyValueRow(canvas, "الرصيد السابق (USD):", "$" + formatMoneyValue(prevUSD, true), regularBodyPaint, width, y) + 5;
            }
            if (prevSYP <= 0.5 && prevUSD <= 0.005 && legacyPrev > 0.01) {
                y = drawKeyValueRow(canvas, "رصيد سابق:", formatWithCurr(legacyPrev, currency), regularBodyPaint, width, y) + 5;
            }
            if (prevCreditSYP > 0.5) {
                y = drawKeyValueRow(canvas, "رصيد دائن سابق (ل.س):", formatMoneyValue(prevCreditSYP, false) + " ل.س", smallPaint, width, y) + 5;
            }
            if (prevCreditUSD > 0.005) {
                y = drawKeyValueRow(canvas, "رصيد دائن سابق ($):", "$" + formatMoneyValue(prevCreditUSD, true), smallPaint, width, y) + 5;
            }

            double receivedAmount = summary.optDouble("receivedAmount", 0.0);
            String receivedCurrency = summary.optString("receivedCurrency", currency);
            String methodLabel = summary.optString("paymentMethodLabel", "نقداً");
            y = drawKeyValueRow(canvas, "المبلغ المستلم (" + methodLabel + "):", formatWithCurr(receivedAmount, receivedCurrency), boldBodyPaint, width, y) + 6;

            boolean hasSplit = summary.optBoolean("hasSplitPayment", false);
            double allocCurr = summary.optDouble("allocatedToCurrentInInvoiceCurrency", 0.0);
            double allocOldUSD = summary.optDouble("allocatedToOldUSD", 0.0);
            double allocOldSYP = summary.optDouble("allocatedToOldSYP", 0.0);
            double excessAmt = summary.optDouble("excessCreditAmount", 0.0);
            String excessCurr = summary.optString("excessCreditCurrency", currency);

            if (hasSplit) {
                if (allocCurr > 0.0001) {
                    y = drawKeyValueRow(canvas, "  • سداد من الفاتورة الحالية:", formatWithCurr(allocCurr, currency), smallPaint, width, y) + 4;
                }
                if (allocOldUSD > 0.0001) {
                    y = drawKeyValueRow(canvas, "  • سداد من الدين القديم ($):", "$" + formatMoneyValue(allocOldUSD, true), smallPaint, width, y) + 4;
                }
                if (allocOldSYP > 0.5) {
                    y = drawKeyValueRow(canvas, "  • سداد من الدين القديم (ل.س):", formatMoneyValue(allocOldSYP, false) + " ل.س", smallPaint, width, y) + 4;
                }
                if (excessAmt > 0.0001) {
                    y = drawKeyValueRow(canvas, "  • فائض محفوظ كرصيد دائن:", formatWithCurr(excessAmt, excessCurr), smallPaint, width, y) + 4;
                }
            }

            double creditApplied = summary.optDouble("creditApplied", 0.0);
            if (creditApplied > 0.0001) {
                y = drawKeyValueRow(canvas, "رصيد دائن مخصوم:", "-" + formatWithCurr(creditApplied, currency), regularBodyPaint, width, y) + 5;
            }

            double remCurr = summary.optDouble("remainingCurrentInvoice", 0.0);
            if (remCurr > 0.0001) {
                y = drawKeyValueRow(canvas, "المتبقي من الفاتورة الحالية:", formatWithCurr(remCurr, currency), boldBodyPaint, width, y) + 6;
            }

            y += 4;
            canvas.drawLine(14, y, width - 14, y, dashedPaint);
            y += 12;

            double finalSYP = summary.optDouble("finalCustomerDebtSYP", 0.0);
            double finalUSD = summary.optDouble("finalCustomerDebtUSD", 0.0);
            double legacyFinal = summary.optDouble("legacyFinalCustomerBalance", 0.0);
            double finalCredSYP = summary.optDouble("finalCustomerCreditSYP", 0.0);
            double finalCredUSD = summary.optDouble("finalCustomerCreditUSD", 0.0);
            boolean hasFinalDual = summary.optBoolean("hasFinalDualFields", false);

            if (finalSYP > 0.5 || finalUSD > 0.005 || hasFinalDual) {
                if (finalSYP > 0.5) {
                    y = drawKeyValueRow(canvas, "الرصيد النهائي (ل.س):", formatMoneyValue(finalSYP, false) + " ل.س", boldBodyPaint, width, y) + 6;
                }
                if (finalUSD > 0.005) {
                    y = drawKeyValueRow(canvas, "الرصيد النهائي ($):", "$" + formatMoneyValue(finalUSD, true), boldBodyPaint, width, y) + 6;
                }
                if (finalSYP <= 0.5 && finalUSD <= 0.005 && finalCredSYP <= 0.5 && finalCredUSD <= 0.005) {
                    y = drawKeyValueRow(canvas, "حالة الحساب:", "خالص (0)", boldBodyPaint, width, y) + 6;
                }
            } else {
                String finalBalStr = legacyFinal > 0.01 ? formatWithCurr(legacyFinal, currency) : "خالص (0)";
                y = drawKeyValueRow(canvas, "الرصيد النهائي على العميل:", finalBalStr, boldBodyPaint, width, y) + 6;
            }

            if (finalCredSYP > 0.5) {
                y = drawKeyValueRow(canvas, "رصيد دائن للعميل (ل.س):", formatMoneyValue(finalCredSYP, false) + " ل.س", boldBodyPaint, width, y) + 6;
            }
            if (finalCredUSD > 0.005) {
                y = drawKeyValueRow(canvas, "رصيد دائن للعميل ($):", "$" + formatMoneyValue(finalCredUSD, true), boldBodyPaint, width, y) + 6;
            }
        } else {
            // Fallback if displaySummary was not attached
            double subtotal = invoice.optDouble("subtotal", 0.0);
            double discount = invoice.optDouble("discount", 0.0);
            double finalTotal = invoice.optDouble("finalTotal", 0.0);
            double paidAmount = invoice.optDouble("paidAmount", 0.0);
            double remainingDebt = invoice.optDouble("remainingDebt", 0.0);
            double prevBalance = invoice.optDouble("previousCustomerBalance", 0.0);

            if (discount > 0) {
                y = drawKeyValueRow(canvas, "المجموع قبل الخصم:", formatMoneyValue(subtotal, isUSD) + " " + currSymbol, regularBodyPaint, width, y) + 6;
                y = drawKeyValueRow(canvas, "الخصم:", "-" + formatMoneyValue(discount, isUSD) + " " + currSymbol, regularBodyPaint, width, y) + 6;
            }
            y = drawKeyValueRow(canvas, "إجمالي الفاتورة:", formatMoneyValue(finalTotal, isUSD) + " " + currSymbol, boldBodyPaint, width, y) + 8;
            if (prevBalance > 0) {
                y = drawKeyValueRow(canvas, "رصيد سابق:", formatMoneyValue(prevBalance, isUSD) + " " + currSymbol, regularBodyPaint, width, y) + 6;
            }
            y = drawKeyValueRow(canvas, "المدفوع:", formatMoneyValue(paidAmount, isUSD) + " " + currSymbol, boldBodyPaint, width, y) + 6;
            double totalRemaining = (prevBalance > 0) ? (prevBalance + remainingDebt) : remainingDebt;
            y = drawKeyValueRow(canvas, "الرصيد النهائي:", formatMoneyValue(totalRemaining, isUSD) + " " + currSymbol, boldBodyPaint, width, y) + 12;
        }

        // IMPORTANT: NEVER print exchange rate on thermal receipts (especially Fixed USD)!

        // Footer Divider
        y += 8;
        canvas.drawLine(14, y, width - 14, y, linePaint);
        y += 16;

        // 6. Notes & Footer
        String notes = invoice.optString("notes", "");
        if (!notes.isEmpty()) {
            y = drawRtlText(canvas, "ملاحظات: " + notes, subHeaderPaint, width - 36, 18, y) + 12;
        }

        String receiptFooter = invoice.optString("receiptFooter", "");
        if (receiptFooter.isEmpty()) {
            receiptFooter = "شكراً لتعاملكم معنا - " + nameStr;
        }
        y = drawCenteredText(canvas, receiptFooter, subHeaderPaint, width, y) + 50;

        return Bitmap.createBitmap(tempBitmap, 0, 0, width, Math.min(y, initialHeight));
    }

    private static int drawCenteredText(Canvas canvas, String text, TextPaint paint, int width, int y) {
        StaticLayout layout = StaticLayout.Builder.obtain(text, 0, text.length(), paint, width - 32)
                .setAlignment(Layout.Alignment.ALIGN_CENTER)
                .setTextDirection(TextDirectionHeuristics.RTL)
                .build();
        canvas.save();
        canvas.translate(16, y);
        layout.draw(canvas);
        canvas.restore();
        return y + layout.getHeight();
    }

    private static int drawRtlText(Canvas canvas, String text, TextPaint paint, int width, int x, int y) {
        StaticLayout layout = StaticLayout.Builder.obtain(text, 0, text.length(), paint, width)
                .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                .setTextDirection(TextDirectionHeuristics.RTL)
                .build();
        canvas.save();
        canvas.translate(x, y);
        layout.draw(canvas);
        canvas.restore();
        return y + layout.getHeight();
    }

    private static int drawKeyValueRow(Canvas canvas, String label, String value, TextPaint paint, int width, int y) {
        int labelMaxW = (int) (width * 0.56f);
        StaticLayout labelLayout = StaticLayout.Builder.obtain(label, 0, label.length(), paint, labelMaxW)
                .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                .setTextDirection(TextDirectionHeuristics.RTL)
                .build();
        canvas.save();
        canvas.translate(width - 16 - labelMaxW, y);
        labelLayout.draw(canvas);
        canvas.restore();

        canvas.drawText(value, 16, y + Math.max(20, labelLayout.getHeight() - 4), paint);
        return y + Math.max(26, labelLayout.getHeight() + 2);
    }

    private static int drawTableRow(Canvas canvas, String colProd, String colQty, String colPrice, String colTotal, TextPaint paint, int width, int y) {
        boolean isNarrow = width < 500;
        int totalX = 14;
        int priceX = isNarrow ? 98 : 138;
        int qtyX = isNarrow ? 178 : 255;
        int prodWidth = Math.max(90, width - 14 - (qtyX + (isNarrow ? 68 : 95)));

        StaticLayout prodLayout = StaticLayout.Builder.obtain(colProd, 0, colProd.length(), paint, prodWidth)
                .setAlignment(Layout.Alignment.ALIGN_NORMAL)
                .setTextDirection(TextDirectionHeuristics.RTL)
                .build();
        canvas.save();
        canvas.translate(width - 14 - prodWidth, y);
        prodLayout.draw(canvas);
        canvas.restore();

        float baselineY = y + (isNarrow ? 18f : 20f);
        canvas.drawText(colTotal, totalX, baselineY, paint);
        canvas.drawText(colPrice, priceX, baselineY, paint);
        canvas.drawText(colQty, qtyX, baselineY, paint);

        return y + Math.max(isNarrow ? 24 : 28, prodLayout.getHeight() + 2);
    }

    private static String formatWithCurr(double num, String currency) {
        boolean usd = "USD".equalsIgnoreCase(currency);
        String formatted = formatMoneyValue(num, usd);
        return usd ? ("$" + formatted) : (formatted + " ل.س");
    }

    private static String formatMoneyValue(double num, boolean isUSD) {
        if (!isUSD) {
            return String.format("%,d", Math.round(num));
        }
        double rounded = Math.round(num * 100.0) / 100.0;
        if (Math.abs(rounded - Math.round(rounded)) < 0.005) {
            return String.format("%,d", Math.round(rounded));
        }
        return String.format("%,.2f", rounded);
    }
}
