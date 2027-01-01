package com.philosophique.reader;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;
import org.json.JSONArray;
import org.json.JSONObject;

public class StudySetsWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new StudySetsFactory(getApplicationContext());
    }

    private static final class StudySetsFactory implements RemoteViewsFactory {
        private final Context context;
        private JSONArray items = new JSONArray();

        StudySetsFactory(Context context) {
            this.context = context;
        }

        @Override
        public void onCreate() {
            items = WidgetStore.getStudySets(context);
        }

        @Override
        public void onDataSetChanged() {
            items = WidgetStore.getStudySets(context);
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
            int countColor = dark ? Color.parseColor("#8CF2F3F7") : Color.parseColor("#8016171C");

            RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_study_set_item);
            String name = obj.optString("name", "未命名学习集");
            String setId = obj.optString("studySetId", "");
            String coverDocId = obj.optString("coverDocId", "");
            int docCount = obj.optInt("docCount", 0);

            row.setTextViewText(R.id.widget_set_name, name);
            row.setTextColor(R.id.widget_set_name, primaryColor);
            row.setTextViewText(R.id.widget_set_count, docCount > 0 ? String.valueOf(docCount) : "");
            row.setTextColor(R.id.widget_set_count, countColor);

            int iconSize = WidgetStore.dp(context, 32);
            float radius = WidgetStore.dp(context, 9);
            Bitmap bmp = coverDocId.isEmpty()
                ? null
                : WidgetStore.loadRoundedCover(context, coverDocId, iconSize, iconSize, radius);
            if (bmp != null) {
                row.setViewPadding(R.id.widget_set_icon, 0, 0, 0, 0);
                row.setImageViewBitmap(R.id.widget_set_icon, bmp);
            } else {
                int pad = WidgetStore.dp(context, 5);
                row.setViewPadding(R.id.widget_set_icon, pad, pad, pad, pad);
                row.setImageViewResource(
                    R.id.widget_set_icon,
                    dark ? R.drawable.widget_ic_folder_dark : R.drawable.widget_ic_folder_light
                );
            }

            Intent fillIn = new Intent();
            fillIn.putExtra(WidgetStore.EXTRA_WIDGET_ACTION, WidgetStore.ACTION_OPEN_SET);
            fillIn.putExtra(WidgetStore.EXTRA_STUDY_SET_ID, setId);
            row.setOnClickFillInIntent(R.id.widget_set_row, fillIn);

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
