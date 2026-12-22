package com.bookreader.shiye;

import java.io.*;

public class LanFrameTest {
    public static void main(String[] args) throws Exception {
        while(true){
            final String value;
            try{value=LanTransport.readFrame(System.in);}
            catch(EOFException end){break;}
            LanTransport.sendFrame(System.out,value);
        }
        for(int n:new int[]{-1,0,48001}){
            ByteArrayOutputStream buffer=new ByteArrayOutputStream();
            new DataOutputStream(buffer).writeInt(n);
            try{
                LanTransport.readFrame(new ByteArrayInputStream(buffer.toByteArray()));
                throw new AssertionError("accepted invalid length");
            }catch(IOException expected){}
        }
    }
}
