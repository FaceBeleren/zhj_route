package com.zhj.route.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class WorkLibraryServiceTest {
    private final ObjectMapper json=new ObjectMapper();
    private final WorkLibraryService service=new WorkLibraryService(null,json);

    private ObjectNode work(){
        ObjectNode w=json.createObjectNode();
        ObjectNode p=w.putArray("points").addObject().put("key","facility:1").put("name","北区").put("type","collect");
        p.putArray("bins").addObject().put("liter",660).put("count",5);
        p.putObject("rules").put("order","first");
        p.putObject("positionSettings").putObject("P1").put("name","东门").putObject("rules").put("trip",2);
        ArrayNode events=w.putArray("records");
        for(int i=0;i<4;i++){
            events.addObject().put("eventId","e"+i).put("parent","facility:1").put("location",i==2?"P2":"P1")
                .put("state",i==3?"skip":i==1?"auto":"manual").put("longitude",118+i*.01)
                .put("latitude",36).put("start",0).put("end",120000);
        }
        return w;
    }

    @Test void preserveSplitAndRules(){
        ObjectNode w=work(),before=w.deepCopy();
        List<ObjectNode> groups=service.generate(w);
        assertEquals(before,w);
        assertEquals(3,groups.size());
        assertEquals(2,groups.get(0).get("eventIds").size());
        assertEquals(1,groups.get(0).get("manualCount").asInt());
        assertEquals("东门",groups.get(0).at("/settings/name").asText());
        assertEquals(2,groups.get(0).at("/settings/rules/trip").asInt());
        assertEquals("first",groups.get(1).at("/settings/rules/order").asText());
        assertEquals(1650,groups.get(0).at("/settings/capacity").asDouble());
        assertEquals(118.005,groups.get(0).get("historyLng").asDouble(),1e-8);
        assertEquals("skip",groups.get(2).at("/settings/type").asText());
        assertFalse(groups.get(2).get("settings").has("capacity"));
    }

    @Test void duplicateEventsAndMissingParentsRejected(){
        ObjectNode w=work();
        ((ObjectNode)w.at("/records/1")).put("eventId","e0");
        assertThrows(IllegalArgumentException.class,()->service.generate(w));
        ((ObjectNode)w.at("/records/1")).put("eventId","e1").put("parent","invalid");
        assertThrows(IllegalArgumentException.class,()->service.generate(w));
    }

    @Test void newPointsAndSingleReassignment(){
        ObjectNode w=work();
        ((ArrayNode)w.get("points")).addObject().put("key","new:2").put("added",true).put("type","collect").put("name","物业");
        ((ObjectNode)w.at("/records/0")).put("parent","new:2");
        List<ObjectNode> groups=service.generate(w);
        assertEquals(4,groups.size());
        assertEquals("e0",groups.get(2).at("/eventIds/0").asText());
        assertEquals(3960,groups.get(2).at("/settings/capacity").asDouble());
        assertEquals("e1",groups.get(0).at("/eventIds/0").asText());
    }
}
