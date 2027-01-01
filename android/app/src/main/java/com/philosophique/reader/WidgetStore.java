package com.philosophique.reader;

import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Shader;
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public final class WidgetStore {
    public static final String PREFS_NAME = "philosophique_widget_prefs";
    public static final String KEY_RECENT_BOOKS = "recent_books_json";
    public static final String KEY_STUDY_SETS = "study_sets_json";
    public static final String KEY_OPACITY = "widget_opacity"; // 35..100
    public static final String KEY_THEME_MODE = "widget_theme_mode"; // auto | light | dark

    public static final String EXTRA_WIDGET_ACTION = "sr_widget_action";
    public static final String EXTRA_STUDY_SET_ID = "sr_study_set_id";
    public static final String EXTRA_DOC_ID = "sr_doc_id";

    public static final String ACTION_OPEN_DOC = "open_doc";
    public static final String ACTION_OPEN_SET = "open_set";
    public static final String ACTION_IMPORT_FILE = "import_file";
    public static final String ACTION_IMPORT_SHARED = "import_shared_file";

    private static final List<JSONObject> PENDING_ACTIONS = new ArrayList<>();

    private WidgetStore() {}

    public static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static int getOpacityPercent(Context context) {
        int val = prefs(context).getInt(KEY_OPACITY, 76);
        return Math.max(35, Math.min(100, val));
    }

    public static int getAlpha255(Context context) {
        return Math.round(getOpacityPercent(context) * 2.55f);
    }

    public static String getThemeMode(Context context) {
        String mode = prefs(context).getString(KEY_THEME_MODE, "auto");
        if ("light".equals(mode) || "dark".equals(mode)) return mode;
        return "auto";
    }

    public static boolean isDarkWidget(Context context) {
        String mode = getThemeMode(context);
        if ("dark".equals(mode)) return true;
        if ("light".equals(mode)) return false;
        int uiMode = context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return uiMode == Configuration.UI_MODE_NIGHT_YES;
    }

    public static JSONArray getRecentBooks(Context context) {
        String raw = prefs(context).getString(KEY_RECENT_BOOKS, "[]");
        try {
            return new JSONArray(raw);
        } catch (Throwable ignored) {
            return new JSONArray();
        }
    }

    public static JSONArray getStudySets(Context context) {
        String raw = prefs(context).getString(KEY_STUDY_SETS, "[]");
        try {
            return new JSONArray(raw);
        } catch (Throwable ignored) {
            return new JSONArray();
        }
    }

    public static void saveData(
        Context context,
        String recentBooksJson,
        String studySetsJson,
        Integer opacity,
        String themeMode
    ) {
        SharedPreferences.Editor editor = prefs(context).edit();
        if (recentBooksJson != null) editor.putString(KEY_RECENT_BOOKS, recentBooksJson);
        if (studySetsJson != null) editor.putString(KEY_STUDY_SETS, studySetsJson);
        if (opacity != null) editor.putInt(KEY_OPACITY, Math.max(35, Math.min(100, opacity)));
        if (themeMode != null && ("auto".equals(themeMode) || "light".equals(themeMode) || "dark".equals(themeMode))) {
            editor.putString(KEY_THEME_MODE, themeMode);
        }
        editor.apply();
        refreshAllWidgets(context);
    }

    public static void refreshAllWidgets(Context context) {
        Context appCtx = context.getApplicationContext();
        AppWidgetManager mgr = AppWidgetManager.getInstance(appCtx);

        int[] recentIds = mgr.getAppWidgetIds(new ComponentName(appCtx, RecentBooksWidgetProvider.class));
        if (recentIds != null && recentIds.length > 0) {
            for (int id : recentIds) {
                RecentBooksWidgetProvider.updateSingleWidget(appCtx, mgr, id);
            }
            mgr.notifyAppWidgetViewDataChanged(recentIds, R.id.widget_list);
        }

        int[] setIds = mgr.getAppWidgetIds(new ComponentName(appCtx, StudySetsWidgetProvider.class));
        if (setIds != null && setIds.length > 0) {
            for (int id : setIds) {
                StudySetsWidgetProvider.updateSingleWidget(appCtx, mgr, id);
            }
            mgr.notifyAppWidgetViewDataChanged(setIds, R.id.widget_sets_list);
        }
    }

    private static String safeId(String docId) {
        if (docId == null) return "";
        return docId.replaceAll("[^a-zA-Z0-9._-]", "_");
    }

    public static File getCoverFile(Context context, String docId) {
        String safe = safeId(docId);
        if (safe.isEmpty()) return null;
        File dir = new File(context.getApplicationContext().getFilesDir(), "widget_covers");
        if (!dir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        }
        return new File(dir, safe + ".jpg");
    }

    public static boolean saveCoverBytes(Context context, String docId, byte[] jpegBytes) {
        if (jpegBytes == null || jpegBytes.length == 0) return false;
        File file = getCoverFile(context, docId);
        if (file == null) return false;
        try (FileOutputStream fos = new FileOutputStream(file)) {
            fos.write(jpegBytes);
            fos.flush();
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static Bitmap loadRoundedCover(Context context, String docId, int targetW, int targetH, float radiusPx) {
        File file = getCoverFile(context, docId);
        if (file == null || !file.exists() || file.length() == 0) return null;
        try {
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            Bitmap src = BitmapFactory.decodeFile(file.getAbsolutePath(), opts);
            if (src == null) return null;

            // Center-crop scale to exact widget slot aspect ratio
            float srcAspect = (float) src.getWidth() / Math.max(1, src.getHeight());
            float dstAspect = (float) targetW / Math.max(1, targetH);
            int cropW = src.getWidth();
            int cropH = src.getHeight();
            int cropX = 0;
            int cropY = 0;
            if (srcAspect > dstAspect) {
                cropW = Math.max(1, Math.round(src.getHeight() * dstAspect));
                cropX = Math.max(0, (src.getWidth() - cropW) / 2);
            } else if (srcAspect < dstAspect) {
                cropH = Math.max(1, Math.round(src.getWidth() / dstAspect));
                cropY = 0; // Keep top of book cover (title region)
            }
            Bitmap cropped = Bitmap.createBitmap(src, cropX, cropY, cropW, cropH);
            Bitmap scaled = Bitmap.createScaledBitmap(cropped, targetW, targetH, true);
            if (cropped != src) cropped.recycle();
            src.recycle();

            Bitmap out = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(out);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            paint.setShader(new BitmapShader(scaled, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP));
            canvas.drawRoundRect(new RectF(0, 0, targetW, targetH), radiusPx, radiusPx, paint);
            scaled.recycle();
            return out;
        } catch (Throwable ignored) {
            return null;
        }
    }

    public static int dp(Context context, float value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    public static synchronized void enqueueLaunchAction(JSONObject action) {
        if (action == null) return;
        PENDING_ACTIONS.add(action);
        while (PENDING_ACTIONS.size() > 16) {
            PENDING_ACTIONS.remove(0);
        }
    }

    public static synchronized List<JSONObject> consumeLaunchActions() {
        List<JSONObject> copy = new ArrayList<>(PENDING_ACTIONS);
        PENDING_ACTIONS.clear();
        return copy;
    }

    public static Intent buildAppLaunchIntent(Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return intent;
    }
}
