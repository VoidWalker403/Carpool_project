from rest_framework import viewsets
from rest_framework.permissions import IsAuthenticated

from .models import Post
from .serializers import PostSerializer


class PostViewSet(viewsets.ModelViewSet):
    """
    /api/posts/        -> list, create
    /api/posts/{id}/   -> retrieve, update, delete
    """
    serializer_class = PostSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        # user can see only their own posts
        return Post.objects.filter(user=self.request.user).order_by("-created_at")

    def perform_create(self, serializer):
        # auto-assign logged-in user
        serializer.save(user=self.request.user)




from rest_framework.generics import ListAPIView
from .models import Node
from .serializers import NodeSerializer


class NodeListView(ListAPIView):
    serializer_class = NodeSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        queryset = Node.objects.all()
        query = self.request.query_params.get("q", "").strip()[:100]
        if query:
            queryset = queryset.filter(name__icontains=query)
        return queryset
