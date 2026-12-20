"""Bounded AST interpreter. No attributes, Python eval, comprehensions or arbitrary calls."""
import ast
import operator

MAX_SIZE = 16384
MAX_NODES = 256


def evaluate(expression, variables, *, render_literal=None):
    if len(expression) > MAX_SIZE:
        raise ValueError('表达式过长')
    tree = ast.parse(expression, mode='eval')
    if sum(1 for _ in ast.walk(tree)) > MAX_NODES:
        raise ValueError('表达式过于复杂')

    def bounded(value):
        if isinstance(value, int) and value.bit_length() > 256:
            raise ValueError('表达式数值超出上限')
        if isinstance(value, (str, list, tuple, dict)) and len(value) > MAX_SIZE:
            raise ValueError('表达式结果超出上限')
        return value

    def visit(node):
        if isinstance(node, ast.Expression): return visit(node.body)
        if isinstance(node, ast.Constant):
            if isinstance(node.value, str) and render_literal is not None:
                return bounded(render_literal(node.value))
            return bounded(node.value)
        if isinstance(node, ast.Name):
            if node.id.startswith('_') or node.id not in variables: raise ValueError('表达式变量不可用')
            return bounded(variables[node.id])
        if isinstance(node, (ast.List, ast.Tuple)): return [visit(item) for item in node.elts]
        if isinstance(node, ast.Dict): return {visit(k): visit(v) for k, v in zip(node.keys, node.values, strict=True)}
        if isinstance(node, ast.Subscript): return bounded(visit(node.value)[visit(node.slice)])
        if isinstance(node, ast.IfExp): return visit(node.body if visit(node.test) else node.orelse)
        if isinstance(node, ast.BoolOp):
            result = visit(node.values[0])
            for item in node.values[1:]:
                if isinstance(node.op, ast.And) and not result: break
                if isinstance(node.op, ast.Or) and result: break
                result = visit(item)
            return result
        if isinstance(node, ast.UnaryOp):
            fn = {ast.Not: operator.not_, ast.USub: operator.neg, ast.UAdd: operator.pos}.get(type(node.op))
            if fn: return bounded(fn(visit(node.operand)))
        if isinstance(node, ast.Compare):
            left = visit(node.left)
            for op, rhs in zip(node.ops, node.comparators, strict=True):
                right = visit(rhs)
                fn = {ast.Eq: operator.eq, ast.NotEq: operator.ne, ast.Lt: operator.lt, ast.LtE: operator.le, ast.Gt: operator.gt, ast.GtE: operator.ge, ast.Is: operator.is_, ast.IsNot: operator.is_not, ast.In: lambda a,b:a in b, ast.NotIn: lambda a,b:a not in b}.get(type(op))
                if not fn or not fn(left, right): return False
                left = right
            return True
        if isinstance(node, ast.BinOp):
            left, right = visit(node.left), visit(node.right)
            fn = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv, ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod}.get(type(node.op))
            if isinstance(node.op, ast.Mult) and isinstance(left, (str,list,tuple)):
                if not isinstance(right,int) or len(left)*max(right,0)>MAX_SIZE: raise ValueError('重复次数超出上限')
            if isinstance(node.op, ast.Mult) and isinstance(right,(str,list,tuple)):
                if not isinstance(left,int) or len(right)*max(left,0)>MAX_SIZE: raise ValueError('重复次数超出上限')
            if isinstance(node.op, ast.Mod) and not isinstance(left,(int,float)): raise ValueError('仅支持数值取余')
            if fn: return bounded(fn(left,right))
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and not node.keywords:
            args = [visit(arg) for arg in node.args]
            if node.func.id == 'fail': raise ValueError(str(args[0] if args else 'workflow code node failed'))
            fn = {'len':len,'min':min,'max':max,'sum':sum,'str':str,'int':int,'float':float,'bool':bool,'list':list,'dict':dict,'sorted':sorted}.get(node.func.id)
            if fn: return bounded(fn(*args))
        raise ValueError('表达式包含不允许的操作')

    return visit(tree)
