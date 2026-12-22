package com.bookreader.shiye;

import android.app.*;
import android.content.Intent;
import android.os.*;
import java.lang.ref.WeakReference;

// The Activity owns the only IndexedDB writer. A service must never recreate its session.
public final class SyncService extends Service {
    private static final String CHANNEL="reader-sync", STOP="com.bookreader.shiye.STOP_SYNC";
    private static final int ID=48;
    private static WeakReference<MainActivity> owner=new WeakReference<>(null);
    private final Handler handler=new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock wake;
    private int displayed=-1;
    private long renewAt;
    private final Runnable tick=this::pulse;

    static void begin(MainActivity activity){
        owner=new WeakReference<>(activity);
        activity.startForegroundService(new Intent(activity,SyncService.class));
    }
    static void end(MainActivity activity){
        if(owner.get()!=activity)return;
        owner.clear();
        activity.stopService(new Intent(activity,SyncService.class));
    }
    @Override public IBinder onBind(Intent intent){return null;}
    @Override public void onCreate(){
        super.onCreate();
        NotificationChannel channel=new NotificationChannel(CHANNEL,"后台同步",NotificationManager.IMPORTANCE_LOW);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
        wake=getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK,"BookReader:Sync");
        wake.setReferenceCounted(false);
    }
    private Notification notification(int flags){
        int pi=PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP),pi);
        PendingIntent stop=PendingIntent.getService(this,1,new Intent(this,SyncService.class).setAction(STOP),pi);
        String text=(flags&1)!=0?"正在同步 GitHub 云备份":(flags&2)!=0?"正在同步局域网书库":"等待下一次自动同步";
        Notification.Builder builder=new Notification.Builder(this,CHANNEL);
        if(Build.VERSION.SDK_INT>=31)builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        return builder.setSmallIcon(R.drawable.ic_sync_status).setColor(0xff126453)
            .setContentTitle("拾页 · 后台同步").setContentText(text).setContentIntent(open)
            .setOngoing(true).setOnlyAlertOnce(true).setCategory(Notification.CATEGORY_SERVICE)
            .addAction(new Notification.Action.Builder(null,"停止本次后台同步",stop).build()).build();
    }
    @Override public int onStartCommand(Intent intent,int flags,int startId){
        if(intent==null||STOP.equals(intent.getAction())){cancel();return START_NOT_STICKY;}
        handler.removeCallbacks(tick);
        displayed=-1;
        pulse();
        return START_NOT_STICKY;
    }
    private void pulse(){
        MainActivity activity=owner.get();
        int flags=activity==null?0:activity.backgroundFlags();
        if(flags==0){stopSelf();return;}
        try{
            if(displayed!=flags){
                startForeground(ID,notification(flags));
                displayed=flags;
            }
            // Hold CPU only during actual transfers. Idle polling does not wake a sleeping phone.
            boolean transferring=(flags&3)!=0;
            long now=SystemClock.elapsedRealtime();
            if(transferring&&(!wake.isHeld()||now>=renewAt)){
                wake.acquire(120000L);renewAt=now+60000L;
            }else if(!transferring&&wake.isHeld())wake.release();
            activity.syncSignal("tick");
            handler.postDelayed(tick,(flags&10)!=0?2000L:10000L);
        }catch(RuntimeException unavailable){cancel();}
    }
    private void cancel(){
        MainActivity activity=owner.get();
        owner.clear();
        if(activity!=null)activity.stopBackgroundSync();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }
    @Override public void onTaskRemoved(Intent root){cancel();}
    @Override public void onTimeout(int startId,int type){cancel();}
    @Override public void onDestroy(){
        handler.removeCallbacks(tick);
        if(wake!=null&&wake.isHeld())wake.release();
        super.onDestroy();
    }
}
