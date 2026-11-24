package com.zhj.route.algorithm;

import java.util.*;

/** Bottom-up port-state planning. Ordering is heuristic; port selection for an order is exact. */
public final class NestedRoutePlanner {
    public static class Node {
        public String id;
        public String parentId;
        public String originalKey;
        public Map<String,Object> point = new LinkedHashMap<>();
        public List<Map<String,Object>> entrances = new ArrayList<>();
        public List<Map<String,Object>> exits = new ArrayList<>();
        public double serviceMinutes;
        public boolean serviceAtPoint;
        public Map<String,Object> schemeWindow = new LinkedHashMap<>();
        public final List<Node> children = new ArrayList<>();
        public final List<State> states = new ArrayList<>();
    }
    public static class State {
        public Node node;
        public int index;
        public Map<String,Object> entrance, exit;
        public double distance, travelMinutes, serviceMinutes;
        public List<State> children = new ArrayList<>();
    }
    public static class Edge {
        public double distance, minutes;
        public Map<String,Object> view;
        public Edge(double distance, double minutes, Map<String,Object> view) {
            this.distance=distance; this.minutes=minutes; this.view=view;
        }
    }
    public interface Edges { Edge get(Map<String,Object> from, Map<String,Object> to); }
    private final Edges edges;
    private long transitions;
    private int searches;
    private final boolean fixedTopLevelOrder;
    public NestedRoutePlanner(Edges edges) { this(edges,false); }
    public NestedRoutePlanner(Edges edges,boolean fixedTopLevelOrder) { this.edges=edges; this.fixedTopLevelOrder=fixedTopLevelOrder; }

    public Node plan(List<Node> nodes, Map<String,Object> start, Map<String,Object> end) {
        if(nodes==null || nodes.isEmpty() || nodes.size()>500) throw new IllegalArgumentException("规划节点数量须为1至500，层级不固定");
        Map<String,Node> byId=new LinkedHashMap<>();
        for(Node n:nodes) {
            if(n.id==null || n.id.trim().isEmpty() || n.id.startsWith("__") || n.id.endsWith("/service") || byId.put(n.id,n)!=null) throw new IllegalArgumentException("节点标识缺失或重复");
            n.children.clear(); n.states.clear();
            if(!Double.isFinite(n.serviceMinutes) || n.serviceMinutes<0) throw new IllegalArgumentException("作业耗时必须非负");
        }
        Node root=new Node(); root.id="__route__"; root.entrances=Collections.singletonList(start); root.exits=Collections.singletonList(end);
        if(byId.containsKey(root.id)) throw new IllegalArgumentException("保留节点标识不可使用");
        for(Node n:nodes) {
            Node parent=n.parentId==null || n.parentId.isEmpty()?root:byId.get(n.parentId);
            if(parent==null || parent==n) throw new IllegalArgumentException("父节点不存在或指向自身");
            parent.children.add(n);
        }
        // Iterative traversal supports arbitrary nesting without a recursive Java call stack.
        List<Node> order=new ArrayList<>(); order.add(root);
        for(int i=0;i<order.size();i++) order.addAll(order.get(i).children);
        if(order.size()!=nodes.size()+1) throw new IllegalArgumentException("嵌套关系存在环或不可达节点");
        Collections.reverse(order);
        for(Node n:order) {
            List<Map<String,Object>> ins=n.entrances.isEmpty()?Collections.singletonList(n.point):n.entrances;
            List<Map<String,Object>> outs=n.exits.isEmpty()?Collections.singletonList(n.point):n.exits;
            if(ins.size()>8 || outs.size()>8) throw new IllegalArgumentException("单节点入口和出口各最多8个");
            for(Map<String,Object> in:ins) for(Map<String,Object> out:outs) {
                State s;
                if(n.children.isEmpty()) {
                    s=new State(); s.distance=edges.get(in,n.point).distance+edges.get(n.point,out).distance;
                    s.travelMinutes=edges.get(in,n.point).minutes+edges.get(n.point,out).minutes;
                } else {
                    List<Node> tasks=new ArrayList<>(n.children);
                    if(n.serviceAtPoint) {
                        Node own=new Node(); own.id=n.id+"/service"; own.parentId=n.id; own.point=n.point; own.serviceMinutes=n.serviceMinutes;
                        State one=new State(); one.node=own; one.entrance=n.point; one.exit=n.point; one.serviceMinutes=n.serviceMinutes; own.states.add(one); tasks.add(own);
                    }
                    s=n==root && fixedTopLevelOrder?evaluate(tasks,in,out):bestOrder(tasks,in,out);
                }
                s.node=n; s.index=n.states.size(); s.entrance=in; s.exit=out; if(n.children.isEmpty() || !n.serviceAtPoint) s.serviceMinutes+=n.serviceMinutes;
                n.states.add(s);
            }
        }
        return root;
    }
    private State bestOrder(List<Node> tasks, Map<String,Object> in, Map<String,Object> out) {
        State best=evaluate(tasks,in,out); List<Node> bestOrder=new ArrayList<>(tasks);
        // Reuse existing insertion optimizer to seed sibling order, using directed port lower bounds.
        List<RoutePoint> proxies=new ArrayList<>(); Map<RoutePoint,Node> lookup=new IdentityHashMap<>();
        RoutePoint a=proxy("start"), b=proxy("end"); proxies.add(a);
        for(Node n:tasks) { RoutePoint p=proxy(n.id); proxies.add(p); lookup.put(p,n); } proxies.add(b);
        List<RoutePoint> seed=new SingleRouteOptimizer().optimize(proxies,(x,y)-> {
            if(x==a && y==b) return edges.get(in,out).distance;
            if(x==a) return entryCost(in,lookup.get(y));
            if(y==b) return exitCost(lookup.get(x),out);
            double cost=Double.POSITIVE_INFINITY;
            for(State left:lookup.get(x).states) for(State right:lookup.get(y).states)
                cost=Math.min(cost,edges.get(left.exit,right.entrance).distance);
            return cost;
        }).getOptimizedPoints();
        List<Node> candidate=new ArrayList<>(); for(int i=1;i<seed.size()-1;i++) candidate.add(lookup.get(seed.get(i)));
        State seeded=evaluate(candidate,in,out);
        if(seeded.distance<best.distance) { best=seeded; bestOrder=candidate; }
        // Each move reselects all port states, rather than freezing an independently optimal gate.
        int local=0;
        for(int from=0;from<bestOrder.size() && local<80 && searches<2000;from++) {
            for(int to=0;to<bestOrder.size() && local<80 && searches<2000;to++) {
                if(from==to) continue;
                List<Node> moved=new ArrayList<>(bestOrder); Node node=moved.remove(from); moved.add(to,node);
                State trial=evaluate(moved,in,out); local++; searches++;
                if(trial.distance+1e-7<best.distance) { best=trial; bestOrder=moved; }
            }
        }
        return best;
    }
    private RoutePoint proxy(String name) { return new RoutePoint(null,name,0D,0D,0,null,null,null,null,null,null); }
    private double entryCost(Map<String,Object> in,Node n) { double v=Double.POSITIVE_INFINITY; for(State s:n.states) v=Math.min(v,edges.get(in,s.entrance).distance); return v; }
    private double exitCost(Node n,Map<String,Object> out) { double v=Double.POSITIVE_INFINITY; for(State s:n.states) v=Math.min(v,edges.get(s.exit,out).distance); return v; }
    private static class Label {
        State state; Label previous; double distance, travel, service;
    }
    private State evaluate(List<Node> order,Map<String,Object> in,Map<String,Object> out) {
        List<Label> prior=new ArrayList<>();
        for(Node n:order) {
            List<Label> next=new ArrayList<>();
            for(State s:n.states) {
                Label best=null;
                if(prior.isEmpty()) {
                    Edge e=edges.get(in,s.entrance); best=new Label(); best.distance=e.distance+s.distance; best.travel=e.minutes+s.travelMinutes; best.service=s.serviceMinutes;
                } else for(Label p:prior) {
                    if(++transitions>20000000L) throw new IllegalArgumentException("本次进出口状态搜索过大，请减少候选进出口或拆分同层区域");
                    Edge e=edges.get(p.state.exit,s.entrance); double d=p.distance+e.distance+s.distance;
                    if(best==null || d<best.distance) { best=new Label(); best.previous=p; best.distance=d; best.travel=p.travel+e.minutes+s.travelMinutes; best.service=p.service+s.serviceMinutes; }
                }
                best.state=s; next.add(best);
            }
            prior=next;
        }
        Label best=null; double cost=Double.POSITIVE_INFINITY; Edge tail=null;
        for(Label p:prior) { Edge e=edges.get(p.state.exit,out); if(p.distance+e.distance<cost) { best=p; cost=p.distance+e.distance; tail=e; } }
        State result=new State(); result.distance=cost; result.travelMinutes=best.travel+tail.minutes; result.serviceMinutes=best.service;
        for(Label p=best;p!=null;p=p.previous) result.children.add(p.state);
        Collections.reverse(result.children); return result;
    }
}
