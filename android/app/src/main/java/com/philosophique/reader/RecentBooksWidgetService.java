package com.philosophique.reader;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import org.json.JSONArray;
import org.json.JSONObject;

public class RecentBooksWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new RecentBooksFactory(getApplicationContext());
    }

    private static final class RecentBooksFactory implements RemoteViewsFactory {
        private final Context context;
        private JSONArray items = new JSONArray();

        RecentBooksFactory(Context context) {
            this.context = context;
        }

        @Override
        public void onCreate() {
            items = WidgetStore.getRecentBooks(context);
        }

        @Override
        public void onDataSetChanged() {
            items = WidgetStore.getRecentBooks(context);
        }

        @Override
        public void onDestroy() {
            items = new JSONArray();
        }

        @Override
        public int getCount() {
            return items.length();
        }

        @Override
        public RemoteViews getViewAt(int position) {
            if (position < 0 || position >= items.length()) return null;
            JSONObject obj = items.optJSONObject(position);
            if (obj == null) return null;

            boolean dark = WidgetStore.isDarkWidget(context);
            int primaryColor = dark ? Color.parseColor("#FFF2F3F7") : Color.parseColor("#FF16171C");
            int subColor = dark ? Color.parseColor("#9EF2F3F7") : Color.parseColor("#9916171C");

            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_recent_book_item);
            String title = obj.optString("title", "未命名文档");
            String subtitle = obj.optString("subtitle", "");
            String setId = obj.optString("studySetId", "");
            String docId = obj.optString("docId", "");

            row.setTextViewText(R.id.widget_book_title, title);
            row.setTextColor(R.id.widget_book_title, primaryColor);
            row.setTextViewText(R.id.widget_book_sub, subtitle);
            row.setTextColor(R.id.widget_book_sub, subColor);

            int coverW = WidgetStore.dp(context, 32);
            int coverH = WidgetStore.dp(context, 42);
            float radius = WidgetStore.dp(context, 6);
            Bitmap bmp = WidgetStore.loadRoundedCover(context, docId, coverW, coverH, radius);
            if (bmp != null) {
                row.setImageViewBitmap(R.id.widget_book_cover, bmp);
            } else {
                row.setImageViewResource(
                    R.id.widget_book_cover,
                    dark ? R.drawable.widget_cover_placeholder_dark : R.drawable.widget_cover_placeholder_light
                );
            }

            // Full-row click fills in docId + studySetId
            Intent fillIn = new Intent();
            fillIn.putExtra(WidgetStore.EXTRA_WIDGET_ACTION, WidgetStore.ACTION_OPEN_DOC);
            fillIn.putExtra(WidgetStore.EXTRA_STUDY_SET_ID, setId);
            fillIn.putExtra(WidgetStore.EXTRA_DOC_ID, docId);
            row.setOnClickFillInIntent(R.id.widget_item_row, fillIn);

            return row;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public boolean hasStableIds() {
            return false;
        }
    }
}
