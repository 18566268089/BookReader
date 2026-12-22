import java.io.*;
import java.security.*;
import java.nio.file.*;

// Loaded in Java source-file mode by the release script. Never pass passwords on the command line.
class SignDesktop {
    public static void main(String[] args) throws Exception {
        String alias=System.getenv("BOOKREADER_KEY_ALIAS");
        KeyStore store=KeyStore.getInstance(new File(System.getenv("BOOKREADER_KEYSTORE")),System.getenv("BOOKREADER_STORE_PASSWORD").toCharArray());
        PublicKey pub=store.getCertificate(alias).getPublicKey();
        if(args.length==0){System.out.write(pub.getEncoded());System.out.flush();return;}
        PrivateKey key=(PrivateKey)store.getKey(alias,System.getenv("BOOKREADER_KEY_PASSWORD").toCharArray());
        Signature s=Signature.getInstance("EC".equals(key.getAlgorithm())?"SHA256withECDSA":"SHA256withRSA");
        s.initSign(key);s.update(Files.readAllBytes(Path.of(args[0])));
        System.out.write(s.sign());System.out.flush();
    }
}
